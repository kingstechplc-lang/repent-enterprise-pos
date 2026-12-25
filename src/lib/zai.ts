// Repent Enterprise — AI provider layer (server-side only).
// Two providers, resolved automatically:
//   1. OpenAI-compatible REST (OPENAI_API_KEY [+ OPENAI_BASE_URL]) — for
//      production hosts (Vercel): works with OpenAI, OpenRouter, Groq,
//      Together, DeepSeek and any /v1/chat/completions + /v1/images endpoint.
//   2. z-ai-web-dev-sdk — the built-in provider of this environment. The SDK
//      reads a .z-ai-config FILE (cwd → $HOME → /etc); on serverless hosts we
//      materialise it from ZAI_CONFIG_JSON into /tmp and point $HOME there.
// Developed and Powered by KINGSTECH PLC.
import fs from 'fs';
import os from 'os';
import path from 'path';
import ZAI from 'z-ai-web-dev-sdk';

export type ChatMessage = { role: 'user' | 'assistant'; content: string };

/** Per-request model overrides (Task 75): the registry resolves which model
 *  answers, at what temperature and with which completion cap. All optional —
 *  callers without a registry (none today) keep the legacy defaults. */
export type ChatOptions = {
  /** Provider model id, e.g. openai/gpt-oss-20b — REQUIRED by OpenRouter and
   *  most OpenAI-compatible gateways; omitted only for providers that pick
   *  their own default (plain OpenAI, the z-ai SDK). */
  model?: string | null;
  temperature?: number;
  maxTokens?: number;
};

let ensured = false;

function ensureZaiConfig(): void {
  try {
    // Task 71 precedence: a dashboard-supplied config (injected into
    // process.env.ZAI_CONFIG_JSON by the integrations credential layer) wins
    // over any pre-provisioned config FILE — the admin's latest intent is
    // always the live one, and a value injected after a previous request can
    // still be materialised (the old `ensured` early-return would have missed
    // it on a warm instance).
    const json = process.env.ZAI_CONFIG_JSON;
    if (json) {
      if (!ensured || !fs.existsSync('/tmp/.z-ai-config')) {
        fs.writeFileSync('/tmp/.z-ai-config', json, 'utf-8');
        process.env.HOME = '/tmp'; // SDK resolves os.homedir() at load time
        ensured = true;
      }
      return;
    }
    const candidates = [
      path.join(process.cwd(), '.z-ai-config'),
      path.join(os.homedir(), '.z-ai-config'),
      '/etc/.z-ai-config',
    ];
    if (candidates.some((p) => fs.existsSync(p))) return; // already configured
  } catch (err) {
    console.error('[ai] z-ai config bootstrap failed:', (err as Error)?.message ?? err);
  }
}

function openAiBase(): string {
  return (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
}

/** Extracts the human-readable reason from an OpenAI-compatible error body
 *  (OpenRouter/Groq/DeepSeek shape: {"error":{"message":"…"}}). */
function providerErrorDetail(status: number, text: string): string {
  let detail = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  try {
    const parsed = JSON.parse(text) as any;
    detail = String(parsed?.error?.message ?? parsed?.message ?? detail).slice(0, 300);
  } catch {
    /* keep the raw slice */
  }
  const hint =
    status === 401 ? ' — the API key was not accepted (check the key and its provider).'
    : status === 402 ? ' — the account has insufficient credits for this model.'
    : status === 404 ? ' — the endpoint or model code was not found (check the base URL and the model code).'
    : status === 429 ? ' — rate limited: too many requests (free-tier models cap daily requests; try again shortly or switch models).'
    : '';
  return `AI provider error ${status}: ${detail}${hint}`;
}

/** Completes a chat with the system prompt as the leading 'assistant' message.
 *  Throws Error with a readable message on failure — callers handle retries. */
export async function aiChatComplete(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
  // ---- Provider 1: OpenAI-compatible REST ----------------------------------
  const key = process.env.OPENAI_API_KEY;
  if (key) {
    const body: Record<string, unknown> = {
      messages,
      temperature: opts?.temperature ?? 0.4,
      max_tokens: opts?.maxTokens ?? 1500,
    };
    // Task 75: the model code from the registry rides along. OpenRouter (the
    // owner's gateway) REQUIRES it — its omission was exactly why the
    // assistant failed with the credentials the owner had already saved.
    if (opts?.model) body.model = opts.model;
    const res = await fetch(`${openAiBase()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(providerErrorDetail(res.status, text));
    }
    const data = await res.json() as any;
    const choice = data.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content === 'string' && content.trim()) return content.trim();
    // Reasoning models (gpt-oss etc.) spend the completion budget on internal
    // reasoning BEFORE any text: a length-finish with empty content means the
    // model's max-tokens is too small for it to finish thinking AND answer.
    if (choice?.finish_reason === 'length') {
      throw new Error('The model ran out of reply tokens while thinking (finish_reason: length) — raise “Max tokens per reply” for this model in AI → Models.');
    }
    throw new Error('AI provider returned an empty response.');
  }

  // ---- Provider 2: z-ai SDK (this environment) ------------------------------
  ensureZaiConfig();
  const zai = await ZAI.create();
  const completion = await zai.chat.completions.create({ messages, thinking: { type: 'disabled' } });
  const content = completion.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) return content.trim();
  throw new Error('The AI service returned an empty response.');
}

/** Maps studio sizes onto the closest size the provider supports. */
function mapImageSize(size: string): string {
  // OpenAI gpt-image-1 / dall-e-3 sizes
  const openai: Record<string, string> = {
    '1024x1024': '1024x1024',
    '1344x768': '1536x1024',
    '1152x864': '1024x1024',
    '768x1344': '1024x1536',
  };
  return openai[size] ?? '1024x1024';
}

/** Generates one image and returns it as base64 PNG. Throws on failure. */
export async function aiGenerateImage(prompt: string, size: string): Promise<string> {
  // ---- Provider 1: OpenAI-compatible REST ----------------------------------
  const key = process.env.OPENAI_API_KEY;
  if (key) {
    const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';
    const res = await fetch(`${openAiBase()}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, prompt, size: mapImageSize(size), n: 1 }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Image provider error ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = await res.json() as any;
    const b64 = data.data?.[0]?.b64_json;
    if (b64) return b64;
    // dall-e-3 style providers may return a URL instead — fetch and inline it.
    const url = data.data?.[0]?.url;
    if (url) {
      const img = await fetch(url);
      const buf = Buffer.from(await img.arrayBuffer());
      return buf.toString('base64');
    }
    throw new Error('Image provider returned no image data.');
  }

  // ---- Provider 2: z-ai SDK (this environment) ------------------------------
  ensureZaiConfig();
  const zai = await ZAI.create();
  const response = await zai.images.generations.create({ prompt, size: size as '1024x1024' });
  const b64 = response.data?.[0]?.base64;
  if (b64) return b64;
  throw new Error('The image service returned no image data.');
}

/** True when at least one AI provider is configured. */
export function aiProviderConfigured(): boolean {
  return !!(process.env.OPENAI_API_KEY || process.env.ZAI_CONFIG_JSON
    || fs.existsSync(path.join(process.cwd(), '.z-ai-config'))
    || fs.existsSync(path.join(os.homedir(), '.z-ai-config'))
    || fs.existsSync('/etc/.z-ai-config'));
}
