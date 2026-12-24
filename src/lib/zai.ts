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

/** Completes a chat with the system prompt as the leading 'assistant' message.
 *  Throws Error with a readable message on failure — callers handle retries. */
export async function aiChatComplete(messages: ChatMessage[]): Promise<string> {
  // ---- Provider 1: OpenAI-compatible REST ----------------------------------
  const key = process.env.OPENAI_API_KEY;
  if (key) {
    const res = await fetch(`${openAiBase()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ messages, temperature: 0.4, max_tokens: 1500 }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`AI provider error ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = await res.json() as any;
    const content = data.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) return content.trim();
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
