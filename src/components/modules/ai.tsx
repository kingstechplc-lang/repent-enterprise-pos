'use client';
// Repent Enterprise — AI Assistant & Creative Studio.
// A business copilot chat grounded in LIVE data (sales, inventory, customers —
// computed server-side per message) with persisted conversations, plus a
// text-to-image studio for promo art with a shared org gallery.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/a11y-dark.css';
import { apiGet, apiPost, apiPatch, apiDelete, errorMessage } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { normalizeAiMarkdown } from '@/lib/ai-markdown';
import { useApp, can } from '../app/store';
import { Loading, EmptyState, formatDate, ConfirmDialog, Badge2, StatCard, formatMoney, PageHeader } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, XAxis, YAxis,
} from 'recharts';
import { useToast } from '@/hooks/use-toast';
import {
  Sparkles, Send, Plus, Trash2, Pencil, Check, X, MessageSquare, Wand2, Download, Loader2,
  TrendingUp, Package, Users, Wallet, AlertTriangle, Megaphone, Bot, History,
  CalendarRange, Activity, RotateCw, LineChart, Cpu, FlaskConical, Star, Plug,
} from 'lucide-react';

type Conversation = { id: string; title: string; createdAt: string; updatedAt: string };
type Msg = { id: string; role: string; content: string; createdAt: string; model?: string | null };
type ImgMeta = { id: string; prompt: string; size: string; createdAt: string };

// Task 75 — the admin-managed chat model registry (mirrors the owner's
// model-spec sheet: code · name · description · pricing · temperature ·
// max tokens · context window · capabilities).
type AiModelDto = {
  id: string; code: string; displayName: string; description: string | null;
  pricingType: string; inputPriceUsd: number | null; outputPriceUsd: number | null;
  temperature: number; temperatureNote: string | null;
  maxTokens: number; maxTokensNote: string | null;
  contextWindow: number; capabilities: string | null;
  isActive: boolean; isDefault: boolean; lastUsedAt: string | null;
  createdAt: string; updatedAt: string;
};
type ModelsRes = { items: AiModelDto[]; provider: { configured: boolean; kind: string; baseUrl: string } };
type TestOutcome = { ok: boolean; latencyMs?: number; preview?: string; message?: string };

const QUICK_PROMPTS: { icon: React.ReactNode; label: string; prompt: string }[] = [
  { icon: <TrendingUp className="h-4 w-4" />, label: 'Sales trend', prompt: 'How are my sales trending? Compare this month with last month and tell me what stands out.' },
  { icon: <Package className="h-4 w-4" />, label: 'What should I reorder?', prompt: 'Look at my low stock items and expiring batches. What should I reorder or clear, and roughly how much will it cost?' },
  { icon: <Users className="h-4 w-4" />, label: 'Best customers', prompt: 'Who are my best customers this month and how can I encourage them to spend more?' },
  { icon: <Wallet className="h-4 w-4" />, label: 'Cash check-in', prompt: 'Summarize my sales and refunds for the last 7 days. Is my cash position healthy?' },
  { icon: <AlertTriangle className="h-4 w-4" />, label: 'Health check', prompt: 'Give me a short business health check: what needs urgent attention right now based on my data?' },
  { icon: <Megaphone className="h-4 w-4" />, label: 'Promotion ideas', prompt: 'Suggest a promotion I could run this week based on my top products and slow movers. Keep it simple for a Ghanaian retail shop.' },
];

const STUDIO_IDEAS = [
  'Vibrant promotional banner for a baby products sale, bold headline space, navy and gold colors, high quality',
  'Cute mother and baby illustration for a Mother\'s Day discount flyer, warm pastel colors, professional',
  'Product photo of a baby lotion bottle on a soft pastel background, studio lighting, high quality',
  'Festive season sale banner for a retail shop in Ghana, red and gold, elegant and modern',
];

const SIZE_OPTIONS: { value: string; label: string }[] = [
  { value: '1024x1024', label: 'Square · 1024×1024' },
  { value: '1344x768', label: 'Landscape · 1344×768' },
  { value: '1152x864', label: 'Classic · 1152×864' },
  { value: '768x1344', label: 'Portrait · 768×1344' },
];

/**
 * Rich markdown renderer for AI output (Task 76). react-markdown alone only
 * understands core markdown — GFM tables, strikethrough, autolinks and task
 * lists arrive via remark-gfm, which is why tables previously fell through
 * as raw pipe text. Every block element below is mapped to a styled element
 * consistent with the app's design system (branded tables, gold accents).
 */
const MD = {
  // ---- prose ----
  p: ({ node, ...props }: any) => <p className="mb-2.5 last:mb-0 leading-relaxed" {...props} />,
  ul: ({ node, className, ...props }: any) => (
    <ul
      className={cn(
        'mb-2.5 last:mb-0 space-y-1',
        /task-list/.test(className ?? '') ? 'list-none pl-1' : 'list-disc pl-5'
      )}
      {...props}
    />
  ),
  ol: ({ node, className, ...props }: any) => (
    <ol
      className={cn(
        'mb-2.5 last:mb-0 space-y-1',
        /task-list/.test(className ?? '') ? 'list-none pl-1' : 'list-decimal pl-5'
      )}
      {...props}
    />
  ),
  li: ({ node, className, ...props }: any) => (
    <li className={cn('leading-relaxed', /task-list/.test(className ?? '') && 'pl-0')} {...props} />
  ),
  strong: ({ node, ...props }: any) => <strong className="font-semibold text-navy-800 dark:text-gold-300" {...props} />,
  em: ({ node, ...props }: any) => <em className="italic" {...props} />,
  del: ({ node, ...props }: any) => <del className="line-through text-muted-foreground" {...props} />,
  // Task-list checkboxes (GFM) — keep them visible but inert.
  input: ({ node, ...props }: any) => (
    <input {...props} disabled className="mr-1.5 translate-y-[1px] accent-gold-500 align-middle" />
  ),

  // ---- headings: scaled down for chat bubbles, not page-size ----
  h1: ({ node, ...props }: any) => <h1 className="text-[15px] font-bold mt-3 mb-1.5 first:mt-0 tracking-tight" {...props} />,
  h2: ({ node, ...props }: any) => <h2 className="text-sm font-bold mt-3 mb-1.5 first:mt-0 tracking-tight" {...props} />,
  h3: ({ node, ...props }: any) => <h3 className="text-sm font-semibold mt-2.5 mb-1 first:mt-0" {...props} />,
  h4: ({ node, ...props }: any) => <h4 className="text-[13px] font-semibold mt-2 mb-1 first:mt-0" {...props} />,
  h5: ({ node, ...props }: any) => <h5 className="text-[13px] font-semibold mt-2 mb-1 first:mt-0" {...props} />,
  h6: ({ node, ...props }: any) => <h6 className="text-[13px] font-semibold mt-2 mb-1 first:mt-0" {...props} />,

  // ---- links ----
  a: ({ node, href, children, ...props }: any) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-gold-700 dark:text-gold-300 underline decoration-gold-500/40 underline-offset-2 hover:decoration-gold-500 hover:text-gold-800 dark:hover:text-gold-200 break-words"
      {...props}
    >
      {children}
    </a>
  ),

  // ---- code: fenced blocks render as brand-navy consoles; inline stays a chip ----
  // `pre` receives the already-mapped <code> element as its child; we take the
  // RAW content + language out of it so the inline chip styling never leaks in.
  pre: ({ node, children }: any) => {
    const codeEl: any = Array.isArray(children) ? children[0] : children;
    const raw = codeEl?.props?.children;
    const lang = /language-([\w-]+)/.exec(codeEl?.props?.className ?? '')?.[1];
    return (
      <div className="relative my-3 rounded-lg overflow-hidden border border-navy-800/60 bg-navy-950 shadow-sm">
        {lang && (
          <span className="absolute top-0 right-0 rounded-bl-md bg-navy-900 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-gold-300">
            {lang}
          </span>
        )}
        <pre
          className="overflow-x-auto p-3.5 text-[12.5px] leading-relaxed text-navy-50"
          style={{ scrollbarWidth: 'thin' }}
        >
          <code className="font-mono">{raw}</code>
        </pre>
      </div>
    );
  },
  code: ({ node, className, children }: any) => (
    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">{children}</code>
  ),

  blockquote: ({ node, ...props }: any) => (
    <blockquote
      className="my-3 rounded-r-md border-l-[3px] border-gold-500 bg-gold-500/5 dark:bg-gold-500/10 px-3 py-1.5 [&>p]:text-foreground"
      {...props}
    />
  ),
  hr: ({ node, ...props }: any) => <hr className="my-4 border-border" {...props} />,

  // ---- GFM tables: branded header, zebra rows, horizontal scroll on narrow panes ----
  table: ({ node, children, ...props }: any) => (
    <div
      className="my-3 w-full max-w-full overflow-x-auto rounded-lg border border-border bg-background shadow-sm"
      style={{ scrollbarWidth: 'thin' }}
    >
      <table className="md-table w-full border-collapse text-[13px]" {...props}>
        {children}
      </table>
    </div>
  ),
  thead: ({ node, ...props }: any) => <thead className="thead-brand" {...props} />,
  tbody: ({ node, ...props }: any) => <tbody className="divide-y divide-border" {...props} />,
  tr: ({ node, ...props }: any) => <tr className="tr-hover" {...props} />,
  th: ({ node, align, ...props }: any) => (
    <th
      className="px-2.5 py-2 font-semibold whitespace-nowrap"
      style={align ? { textAlign: align as 'left' | 'center' | 'right' } : undefined}
      {...props}
    />
  ),
  td: ({ node, align, ...props }: any) => (
    <td
      className="px-2.5 py-1.5 align-top [word-break:break-word]"
      style={align ? { textAlign: align as 'left' | 'center' | 'right' } : undefined}
      {...props}
    />
  ),

  // Images (rare in replies) — never break the bubble layout.
  img: ({ node, alt, ...props }: any) => (
    <img alt={alt ?? ''} className="my-2 max-w-full rounded-lg border border-border" loading="lazy" {...props} />
  ),
};

/** One markdown surface for every AI output: GFM on, styled components on,
 *  fenced code syntax-highlighted (a11y-dark tokens suit the navy console).
 *  normalizeAiMarkdown first converts the HTML habits small models emit
 *  (`<br>`, `<b>`, `&nbsp;`, `•` bullets) into pure markdown, so nothing
 *  shows as literal angle-bracket text. */
export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={MD}>
      {normalizeAiMarkdown(children)}
    </ReactMarkdown>
  );
}

// ============================== Assistant ==============================

function AssistantChat() {
  const { toast } = useToast();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Task 75 — the model registry powering the per-conversation picker.
  // ''-free sentinel: Radix Select can't carry an empty item value, so the
  // "no explicit choice → org default" option is the literal string 'default'.
  const [models, setModels] = useState<AiModelDto[]>([]);
  const [modelChoice, setModelChoice] = useState<string>('default');
  const MODEL_STORE_KEY = 'repent.ai.modelId';

  const activeModels = useMemo(() => models.filter((m) => m.isActive), [models]);
  const defaultModel = useMemo(
    () => activeModels.find((m) => m.isDefault) ?? activeModels[0] ?? null,
    [activeModels]
  );

  const loadConversations = async () => {
    try {
      const res = await apiGet<{ items: Conversation[] }>('/api/ai/conversations');
      setConversations(res.items);
    } catch (err) {
      toast({ title: 'Could not load conversations', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => { void loadConversations(); }, []);

  // Load the org's model catalog once: seeds the registry on first ever use,
  // then restores the user's remembered pick (when it still exists + is on).
  useEffect(() => {
    (async () => {
      try {
        const res = await apiGet<ModelsRes>('/api/ai/models');
        setModels(res.items);
        const remembered = window.localStorage.getItem(MODEL_STORE_KEY);
        if (remembered && remembered !== 'default' && res.items.some((m) => m.id === remembered && m.isActive)) {
          setModelChoice(remembered);
        }
      } catch {
        // A failed catalog load must never block chatting — the picker simply
        // stays on "default" and the server resolves the org's default model.
      }
    })();
  }, []);

  const pickModel = (v: string) => {
    setModelChoice(v);
    try { window.localStorage.setItem(MODEL_STORE_KEY, v); } catch { /* private mode etc. */ }
  };

  const open = async (id: string) => {
    if (sending) return;
    setActiveId(id);
    setLoadingMessages(true);
    try {
      const res = await apiGet<{ messages: Msg[] }>(`/api/ai/conversations/${id}`);
      setMessages(res.messages);
    } catch (err) {
      toast({ title: 'Could not open conversation', description: errorMessage(err), variant: 'destructive' });
      setActiveId(null);
    } finally {
      setLoadingMessages(false);
    }
  };

  const newChat = () => { setActiveId(null); setMessages([]); setInput(''); };

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || sending) return;
    setInput('');
    setSending(true);
    setMessages((ms) => [...ms, { id: `tmp-${Date.now()}`, role: 'user', content: message, createdAt: new Date().toISOString() }]);
    try {
      const res = await apiPost<{ conversationId: string; reply: string; model: { id: string; code: string; displayName: string } | null }>('/api/ai/chat', {
        conversationId: activeId, message,
        modelId: modelChoice === 'default' ? undefined : modelChoice,
      });
      setActiveId(res.conversationId);
      setMessages((ms) => [...ms, { id: `a-${Date.now()}`, role: 'assistant', content: res.reply, createdAt: new Date().toISOString(), model: res.model?.displayName ?? null }]);
      void loadConversations();
    } catch (err) {
      setMessages((ms) => ms.filter((m) => !m.id.startsWith('tmp-')));
      setInput(message); // don't eat the user's text on failure — let them retry or copy it elsewhere
      toast({ title: 'The assistant could not reply', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  // Keep the newest message in view — but never scroll the EMPTY state: it now
  // scrolls internally (viewport-constrained card), and jumping to its bottom
  // would hide the heading + first chips on load.
  useEffect(() => {
    if (messages.length === 0 && !sending) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const saveTitle = async (id: string) => {
    const title = editTitle.trim();
    setEditingId(null);
    if (!title) return;
    try {
      await apiPatch(`/api/ai/conversations/${id}`, { title });
      setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, title } : c)));
    } catch (err) {
      toast({ title: 'Rename failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await apiDelete(`/api/ai/conversations/${target.id}`);
      setConversations((cs) => cs.filter((c) => c.id !== target.id));
      if (activeId === target.id) newChat();
      toast({ title: 'Conversation deleted' });
    } catch (err) {
      toast({ title: 'Delete failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const activeTitle = conversations.find((c) => c.id === activeId)?.title ?? 'New conversation';

  return (
    // `relative` — the composer's sr-only <Label> is position:absolute; without a
    // positioned ancestor its containing block is the viewport, so it lands at its
    // static position in MAIN's scrolled content — document-y below the app shell —
    // and silently makes the whole page scrollable (pushes the header off-screen
    // once anything scrolls the window). Containing it here pins it inside the card.
    <div className="relative grid gap-4 lg:grid-cols-[280px_1fr] lg:h-full lg:grid-rows-[minmax(0,1fr)]">
      {/* Conversations sidebar */}
      <Card className="hidden lg:flex flex-col min-h-0">
        <CardContent className="p-3 flex flex-col gap-2 min-h-0 flex-1">
          <Button onClick={newChat} className="w-full bg-gradient-to-r from-gold-500 to-gold-600 text-navy-950 font-semibold hover:from-gold-400 hover:to-gold-500">
            <Plus className="h-4 w-4 mr-1" />New conversation
          </Button>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-1 flex items-center gap-1"><History className="h-3 w-3" />History</p>
          <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-1" style={{ scrollbarWidth: 'thin' }}>
            {loadingList ? <Loading rows={4} /> : conversations.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6 px-2">No conversations yet. Ask your first question!</p>
            ) : conversations.map((c) => {
              const active = c.id === activeId;
              return (
                <div key={c.id} className={`group rounded-lg border px-2.5 py-2 transition-colors ${active ? 'border-gold-500/50 bg-gold-500/10' : 'border-transparent hover:bg-muted/60'}`}>
                  {editingId === c.id ? (
                    <div className="flex items-center gap-1">
                      <Input
                        autoFocus value={editTitle} onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') void saveTitle(c.id); if (e.key === 'Escape') setEditingId(null); }}
                        className="h-7 text-xs" aria-label="Conversation title"
                      />
                      <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => void saveTitle(c.id)} aria-label="Save title"><Check className="h-3.5 w-3.5" /></Button>
                      <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => setEditingId(null)} aria-label="Cancel rename"><X className="h-3.5 w-3.5" /></Button>
                    </div>
                  ) : (
                    <div className="flex items-start gap-1">
                      <button onClick={() => void open(c.id)} className="min-w-0 flex-1 text-left" title={c.title}>
                        <p className={`text-sm truncate ${active ? 'font-semibold' : 'font-medium'}`}>{c.title}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{formatDate(c.updatedAt)}</p>
                      </button>
                      <div className="flex shrink-0 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                        <Button size="icon" variant="ghost" className="h-6 w-6" aria-label="Rename conversation"
                          onClick={() => { setEditingId(c.id); setEditTitle(c.title); }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-6 w-6 text-rose-600 hover:text-rose-700" aria-label="Delete conversation"
                          onClick={() => setDeleteTarget(c)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-[10px] text-muted-foreground leading-relaxed border-t pt-2">
            Conversations are private to your account and saved so you can continue later.
          </p>
        </CardContent>
      </Card>

      {/* Chat pane — gap-0/py-0: the shadcn Card defaults (gap-6 py-6) would eat
          ~96px of the now viewport-constrained height and squeeze the message
          list to a sliver; each section already carries its own padding. */}
      <Card className="relative flex flex-col overflow-hidden min-h-0 gap-0 py-0">
        <div className="shrink-0 bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 border-b border-gold-500/50 px-4 sm:px-5 py-2.5 flex items-center gap-3">
          <div className="h-8 w-8 shrink-0 rounded-lg bg-gold-500 flex items-center justify-center"><Bot className="h-4.5 w-4.5 text-navy-950" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-white truncate">{activeTitle}</p>
            <p className="text-xs text-white/70">Grounded in your live sales, inventory &amp; customer data</p>
          </div>
          {/* Task 75 — the model picker: which registry model answers this chat.
              Styled for the navy header bar; 'default' = the org's default model. */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <Select value={modelChoice} onValueChange={pickModel}>
              <SelectTrigger
                aria-label="Chat model"
                className="h-8 w-[168px] lg:w-[200px] border-white/25 bg-navy-950/40 text-white text-xs hover:bg-navy-950/60 focus:ring-gold-500/50"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  Default{defaultModel ? ` · ${defaultModel.displayName}` : ''}
                </SelectItem>
                {activeModels.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.displayName}{m.isDefault ? ' (default)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Badge2 tone="gold">AI</Badge2>
          </div>
        </div>

        {/* Mobile conversation picker + model picker (Task 75) */}
        <div className="lg:hidden flex items-center gap-2 px-3 py-2 border-b">
          <Select value={activeId ?? 'new'} onValueChange={(v) => (v === 'new' ? newChat() : void open(v))}>
            <SelectTrigger className="bg-background flex-1 min-w-0" aria-label="Conversation"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="new">＋ New conversation</SelectItem>
              {conversations.map((c) => <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={modelChoice} onValueChange={pickModel}>
            <SelectTrigger className="bg-background w-[150px] shrink-0" aria-label="Chat model"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Default{defaultModel ? ` · ${defaultModel.displayName}` : ''}</SelectItem>
              {activeModels.map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.displayName}{m.isDefault ? ' (default)' : ''}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4 space-y-4 bg-muted/20" style={{ scrollbarWidth: 'thin' }} aria-busy={sending}>
          {loadingMessages ? (
            <Loading rows={3} />
          ) : messages.length === 0 && !sending ? (
            // min-h-full (not h-full): with justify-center, content taller than the
            // pane overflows symmetrically and the TOP half becomes unreachable
            // (clipped, unscrollable) — the heading + first chips vanished on short
            // viewports. min-h-full keeps the centring when it fits and top-anchors
            // (fully scrollable) when it doesn't.
            <div className="min-h-full flex flex-col items-center justify-center text-center py-8 px-2">
              <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-navy-800 to-navy-950 flex items-center justify-center shadow-md mb-3">
                <Sparkles className="h-7 w-7 text-gold-400" />
              </div>
              <p className="font-semibold">Ask me anything about your business</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                I read your live sales, stock, expiry and customer records before every answer — no guessing.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-5 w-full max-w-xl">
                {QUICK_PROMPTS.map((q) => (
                  <button key={q.label}
                    onClick={() => void send(q.prompt)}
                    className="flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-left text-sm hover:border-gold-500/60 hover:bg-gold-500/5 transition-colors">
                    <span className="text-gold-600 dark:text-gold-300 shrink-0">{q.icon}</span>
                    <span className="font-medium truncate">{q.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((m) => m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-br-sm bg-navy-800 text-white px-4 py-2.5 text-sm shadow-sm whitespace-pre-wrap break-words">
                    {m.content}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex items-start gap-2.5">
                  <div className="h-8 w-8 shrink-0 rounded-lg bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center shadow-sm mt-0.5">
                    <Sparkles className="h-4 w-4 text-navy-950" />
                  </div>
                  <div className="min-w-0 max-w-[92%] sm:max-w-[85%] rounded-2xl rounded-bl-sm bg-card border px-4 py-3 text-sm shadow-sm break-words">
                    <Markdown>{m.content}</Markdown>
                    {m.model && <p className="text-[10px] text-muted-foreground mt-1.5 border-t pt-1.5">via {m.model}</p>}
                  </div>
                </div>
              ))}
              {sending && (
                <div className="flex items-start gap-2.5">
                  <div className="h-8 w-8 shrink-0 rounded-lg bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center shadow-sm mt-0.5">
                    <Sparkles className="h-4 w-4 text-navy-950" />
                  </div>
                  <div className="rounded-2xl rounded-bl-sm bg-card border px-4 py-3.5 shadow-sm flex gap-1.5 items-center" aria-label="Assistant is typing">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="h-2 w-2 rounded-full bg-gold-500 animate-bounce" style={{ animationDelay: `${i * 150}ms` }} />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Composer */}
        <form
          className="shrink-0 border-t bg-card p-3 sm:px-4 flex items-end gap-2"
          onSubmit={(e) => { e.preventDefault(); void send(input); }}
        >
          <div className="flex-1">
            <Label htmlFor="ai-input" className="sr-only">Message the AI assistant</Label>
            <Textarea
              id="ai-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); }
              }}
              rows={Math.min(4, Math.max(1, input.split('\n').length))}
              placeholder="Ask about sales, stock, customers, promotions… (Enter to send, Shift+Enter for a new line)"
              className="resize-none bg-background min-h-[2.75rem]"
              disabled={sending}
            />
          </div>
          <Button type="submit" disabled={sending || !input.trim()} className="bg-gradient-to-r from-gold-500 to-gold-600 text-navy-950 font-semibold hover:from-gold-400 hover:to-gold-500 h-10">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="hidden sm:inline ml-1">{sending ? 'Thinking…' : 'Send'}</span>
          </Button>
        </form>
      </Card>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Delete this conversation?"
        description={`"${deleteTarget?.title ?? ''}" and all its messages will be permanently removed.`}
        confirmLabel="Delete"
        destructive
        onConfirm={doDelete}
      />
    </div>
  );
}

// ============================== Creative Studio ==============================

function CreativeStudio() {
  const { toast } = useToast();
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [generating, setGenerating] = useState(false);
  const [gallery, setGallery] = useState<ImgMeta[]>([]);
  const [current, setCurrent] = useState<ImgMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ImgMeta | null>(null);

  const loadGallery = async () => {
    try {
      const res = await apiGet<{ items: ImgMeta[] }>('/api/ai/image');
      setGallery(res.items);
    } catch (err) {
      toast({ title: 'Could not load gallery', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadGallery(); }, []);

  useEffect(() => { setImgLoaded(false); }, [current?.id]);

  const generate = async () => {
    const p = prompt.trim();
    if (!p || generating) return;
    setGenerating(true);
    try {
      const res = await apiPost<ImgMeta>('/api/ai/image', { prompt: p, size });
      setCurrent(res);
      void loadGallery();
      toast({ title: 'Image ready', description: 'Saved to your org gallery.' });
    } catch (err) {
      toast({ title: 'Generation failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setGenerating(false);
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await apiDelete(`/api/ai/image/${target.id}`);
      setGallery((gs) => gs.filter((g) => g.id !== target.id));
      if (current?.id === target.id) setCurrent(null);
      toast({ title: 'Image deleted' });
    } catch (err) {
      toast({ title: 'Delete failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const aspect = useMemo(() => {
    if (!current) return '1 / 1';
    const [w, h] = current.size.split('x').map(Number);
    return `${w} / ${h}`;
  }, [current]);

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      {/* Generator */}
      <Card className="h-fit">
        <CardContent className="p-4 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="studio-prompt">Describe the image</Label>
            <Textarea
              id="studio-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. Vibrant promotional banner for a baby products sale, navy and gold colors…"
              rows={4}
              className="bg-background"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Format</Label>
            <Select value={size} onValueChange={setSize}>
              <SelectTrigger className="bg-background" aria-label="Image format"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SIZE_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button
            onClick={() => void generate()}
            disabled={generating || prompt.trim().length < 3}
            className="w-full bg-gradient-to-r from-gold-500 to-gold-600 text-navy-950 font-semibold hover:from-gold-400 hover:to-gold-500"
          >
            {generating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Wand2 className="h-4 w-4 mr-2" />}
            {generating ? 'Creating your image…' : 'Generate image'}
          </Button>
          <div className="space-y-1.5">
            <Label className="text-xs">Need inspiration?</Label>
            <div className="space-y-1.5">
              {STUDIO_IDEAS.map((idea, i) => (
                <button key={i} onClick={() => setPrompt(idea)}
                  className="w-full text-left text-xs rounded-lg border px-2.5 py-2 hover:border-gold-500/60 hover:bg-gold-500/5 transition-colors line-clamp-2">
                  {idea}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Result + gallery */}
      <div className="space-y-4 min-w-0">
        <Card className="overflow-hidden">
          <CardContent className="p-4">
            {generating && !current ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin text-gold-500" />
                <p className="text-sm">Painting your image… this can take up to a minute or two.</p>
              </div>
            ) : current ? (
              <div className="space-y-3">
                <div className="relative rounded-xl overflow-hidden border bg-muted/30 mx-auto max-w-2xl" style={{ aspectRatio: aspect }}>
                  {!imgLoaded && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
                  <img
                    src={`/api/ai/image/${current.id}`}
                    alt={current.prompt}
                    onLoad={() => setImgLoaded(true)}
                    className={`w-full h-full object-contain transition-opacity duration-500 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`}
                  />
                </div>
                <p className="text-xs text-muted-foreground text-center px-4">{current.prompt}</p>
                <div className="flex items-center justify-center gap-2">
                  <Button variant="outline" asChild>
                    <a href={`/api/ai/image/${current.id}`} download={`repent-ai-${current.id}.png`}>
                      <Download className="h-4 w-4 mr-1.5" />Download PNG
                    </a>
                  </Button>
                  <Button variant="outline" className="text-rose-600 hover:text-rose-700" onClick={() => setDeleteTarget(current)}>
                    <Trash2 className="h-4 w-4 mr-1.5" />Delete
                  </Button>
                </div>
              </div>
            ) : (
              <EmptyState
                title="Your creative studio"
                description="Describe a promo banner, flyer artwork or product visual and the AI will paint it. Everything you generate is saved to your org gallery."
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Org gallery — latest {gallery.length || ''}</p>
            {loading ? <Loading rows={2} /> : gallery.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">Nothing here yet — your generated images will appear in this shared gallery.</p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                {gallery.map((g) => (
                  <button key={g.id} onClick={() => setCurrent(g)} title={g.prompt}
                    className={`group relative rounded-lg overflow-hidden border aspect-square transition-all ${current?.id === g.id ? 'border-gold-500 ring-2 ring-gold-500/30' : 'border-border hover:border-gold-500/50'}`}>
                    <img src={`/api/ai/image/${g.id}`} alt={g.prompt} loading="lazy" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Delete this image?"
        description="It will be removed from the org gallery for everyone."
        confirmLabel="Delete"
        destructive
        onConfirm={doDelete}
      />
    </div>
  );
}

// ============================== Forecasting & Insights ==============================

type ForecastData = {
  orgName: string;
  scope: string;
  hasData: boolean;
  ccy: string;
  history: { date: string; gross: number; tx: number }[];
  forecast: { date: string; expected: number; lower: number; upper: number }[];
  weekdayProfile: { weekday: string; avgGross: number; factor: number }[];
  products: { id: string; name: string; units30: number; revenue30: number; velocity: number; onHand: number; reorder: number; daysCover: number | null; status: 'REORDER' | 'WATCH' | 'OK' | 'UNKNOWN' }[];
  categories: { name: string; revenue: number }[];
  kpis: { forecast7: number; forecast30: number; avgDaily: number; trendPct: number | null; sigma: number; lowConfidence: boolean; last30Gross: number; prior30Gross: number };
};

const fmtMaj = (n: number) => n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const axisMoney = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(Math.round(v)));
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });

function ForecastTooltip({ active, payload, ccy }: { active?: boolean; payload?: any[]; ccy: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0]?.payload;
  if (!p) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="font-semibold mb-1">{p.fullLabel ?? p.day}</p>
      {p.actual != null && <p className="text-muted-foreground">Actual: <span className="font-mono font-medium text-foreground">{ccy} {fmtMaj(p.actual)}</span>{p.tx != null && <> · {p.tx} tx</>}</p>}
      {p.expected != null && <p className="text-muted-foreground">Forecast: <span className="font-mono font-medium text-gold-700 dark:text-gold-300">{ccy} {fmtMaj(p.expected)}</span></p>}
      {p.lower != null && <p className="text-muted-foreground">Range: <span className="font-mono">{ccy} {fmtMaj(p.lower)} – {fmtMaj(p.lower + p.bandWidth)}</span></p>}
    </div>
  );
}

function ForecastSection() {
  const { user } = useApp();
  const [data, setData] = useState<ForecastData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [narrative, setNarrative] = useState<string | null>(null);
  const [narrLoading, setNarrLoading] = useState(false);
  const [narrError, setNarrError] = useState<string | null>(null);

  const loadStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<ForecastData>('/api/ai/forecast');
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const loadNarrative = async () => {
    setNarrLoading(true);
    setNarrError(null);
    setNarrative(null);
    try {
      const res = await apiGet<{ narrative: string }>('/api/ai/forecast?part=narrative');
      setNarrative(res.narrative);
    } catch (err) {
      setNarrError(errorMessage(err));
    } finally {
      setNarrLoading(false);
    }
  };

  useEffect(() => { void loadStats(); }, []);
  // The AI narrative is fetched AFTER the statistics so the charts render first.
  useEffect(() => { if (data?.hasData) void loadNarrative(); }, [data?.hasData]);

  // Chart series: 90 days of history + bridge point + 30 days of forecast.
  const chartData = useMemo(() => {
    if (!data) return [];
    const hist = data.history.map((h) => ({
      day: dayLabel(h.date), fullLabel: `${dayLabel(h.date)} (actual)`, actual: h.gross / 100, tx: h.tx,
    }));
    if (data.history.length === 0) return hist;
    const last = data.history[data.history.length - 1];
    const bridge = {
      day: dayLabel(last.date), fullLabel: `${dayLabel(last.date)} (today)`, actual: last.gross / 100,
      expected: last.gross / 100, lower: undefined as number | undefined, bandWidth: undefined as number | undefined,
    };
    const fc = data.forecast.map((f) => ({
      day: dayLabel(f.date), fullLabel: `${dayLabel(f.date)} (forecast)`,
      expected: f.expected / 100, lower: f.lower / 100, bandWidth: (f.upper - f.lower) / 100,
    }));
    return [...hist, bridge, ...fc];
  }, [data]);

  const weekdayData = useMemo(
    () => (data ? data.weekdayProfile.map((w) => ({ weekday: w.weekday, avg: w.avgGross / 100, factor: w.factor })) : []),
    [data],
  );

  const statusBadge = (s: string) => {
    switch (s) {
      case 'REORDER': return <Badge2 tone="rose">Reorder now</Badge2>;
      case 'WATCH': return <Badge2 tone="amber">Watch</Badge2>;
      case 'UNKNOWN': return <Badge2 tone="slate">Not tracked</Badge2>;
      default: return <Badge2 tone="green">Healthy</Badge2>;
    }
  };

  if (loading) return <Loading rows={6} />;
  if (error) {
    return <EmptyState title="Forecast unavailable" description={error} action={<Button onClick={() => void loadStats()}>Retry</Button>} />;
  }
  if (!data) return null;

  if (!data.hasData) {
    return (
      <EmptyState
        title="Forecasting needs sales history"
        description="Once you record a few sales, this section projects your next 30 days, flags products running out and writes an AI analysis of your numbers. Make a sale at the POS to get started."
      />
    );
  }

  const ccy = data.ccy;
  const k = data.kpis;
  const trendUp = k.trendPct === null || k.trendPct >= 0;

  return (
    <div className="space-y-4">
      {/* Header strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge2 tone="navy">{data.scope === 'all branches' ? 'All branches' : data.scope.replace('branch: ', '')}</Badge2>
          <Badge2 tone={k.lowConfidence ? 'amber' : 'green'}>
            {k.lowConfidence ? 'Indicative — limited history' : 'Seasonal model · ±1σ band'}
          </Badge2>
          <span className="text-xs text-muted-foreground">90-day history → 30-day projection</span>
        </div>
        <Button variant="outline" size="sm" onClick={() => { void loadStats(); if (data.hasData) void loadNarrative(); }}>
          <RotateCw className="h-3.5 w-3.5 mr-1.5" />Refresh
        </Button>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 stagger">
        <StatCard title="Next 7 days" value={`${ccy} ${fmtMaj(k.forecast7 / 100)}`} sub="Projected takings" icon={<CalendarRange className="h-5 w-5" />} tone="gold" />
        <StatCard title="Next 30 days" value={`${ccy} ${fmtMaj(k.forecast30 / 100)}`} sub="Projected takings" icon={<TrendingUp className="h-5 w-5" />} tone="navy" />
        <StatCard title="Projected daily avg" value={`${ccy} ${fmtMaj(k.avgDaily / 100)}`} sub={`±${ccy} ${fmtMaj(k.sigma / 100)} typical swing`} icon={<Activity className="h-5 w-5" />} tone="green" />
        <StatCard
          title="30-day trend"
          value={k.trendPct === null ? '—' : `${k.trendPct >= 0 ? '+' : ''}${k.trendPct.toFixed(1)}%`}
          sub={`vs previous 30 days (${ccy} ${fmtMaj(k.last30Gross / 100)})`}
          icon={<TrendingUp className="h-5 w-5" />}
          tone={trendUp ? 'green' : 'rose'}
        />
      </div>

      {/* Forecast chart */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
            <p className="text-sm font-semibold">Daily takings — history &amp; forecast</p>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-[#2B4D88]" />Actual</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-gold-500" />Forecast</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-gold-500/20" />Confidence band</span>
            </div>
          </div>
          <ChartContainer config={{ actual: { label: 'Actual' }, expected: { label: 'Forecast' } }} className="h-80 w-full">
            <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="fcActual" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2B4D88" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#2B4D88" stopOpacity={0.03} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={40} />
              <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={axisMoney} />
              <ChartTooltip content={<ForecastTooltip ccy={ccy} />} />
              {/* Confidence band: stacked transparent base + band width (forecast region only) */}
              <Area dataKey="lower" stackId="band" stroke="none" fill="none" legendType="none" name="bandLow" isAnimationActive={false} />
              <Area dataKey="bandWidth" stackId="band" stroke="none" fill="#C9981F" fillOpacity={0.16} legendType="none" name="band" isAnimationActive={false} />
              <Area dataKey="actual" type="monotone" stroke="#2B4D88" strokeWidth={1.5} fill="url(#fcActual)" />
              <Line dataKey="expected" type="monotone" stroke="#C9981F" strokeWidth={2} strokeDasharray="6 3" dot={false} />
            </ComposedChart>
          </ChartContainer>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Weekday profile */}
        <Card className="min-w-0">
          <CardContent className="p-4">
            <p className="text-sm font-semibold mb-1">Weekday pattern</p>
            <p className="text-xs text-muted-foreground mb-3">Average takings per weekday (last 8 weeks) — plan staffing and promotions around your strongest days.</p>
            <ChartContainer config={{ avg: { label: 'Avg takings' } }} className="h-56 w-full">
              <BarChart data={weekdayData} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="weekday" tickLine={false} axisLine={false} tickMargin={8} />
                <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={axisMoney} />
                <ChartTooltip content={<ForecastTooltip ccy={ccy} />} />
                <Bar dataKey="avg" radius={[4, 4, 0, 0]} maxBarSize={42}>
                  {weekdayData.map((w, i) => (
                    <Cell key={i} fill={w.factor >= 1.15 ? '#C9981F' : '#2B4D88'} />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>

        {/* AI insights */}
        <Card className="min-w-0">
          <CardContent className="p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center shrink-0">
                  <Sparkles className="h-4 w-4 text-navy-950" />
                </div>
                <div>
                  <p className="text-sm font-semibold">AI insights — what the numbers mean</p>
                  <p className="text-xs text-muted-foreground">Written from the exact figures above, never invented</p>
                </div>
              </div>
              {!narrLoading && (
                <Button variant="ghost" size="icon" aria-label="Regenerate insights" onClick={() => void loadNarrative()}>
                  <RotateCw className="h-4 w-4" />
                </Button>
              )}
            </div>
            {narrLoading ? (
              <div className="flex flex-col items-center justify-center py-10 gap-3 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin text-gold-500" />
                <p className="text-sm">Analysing your last 90 days…</p>
              </div>
            ) : narrative ? (
              <div className="text-sm"><Markdown>{narrative}</Markdown></div>
            ) : narrError ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm text-amber-800 dark:text-amber-300">
                {narrError}
                {user?.isSuperAdmin && (
                  <p className="text-xs mt-1.5 text-amber-700 dark:text-amber-400">
                    Server administrators: set an OPENAI_API_KEY environment variable to switch on AI-written insights. The statistical forecast on this page works without it.
                  </p>
                )}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Product demand cover */}
      {data.products.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <p className="text-sm font-semibold mb-1">Demand forecast by product</p>
            <p className="text-xs text-muted-foreground mb-3">Top sellers of the last 30 days, their selling speed and how many days of stock remain at that pace.</p>
            <div className="border rounded-lg overflow-auto max-h-96" style={{ scrollbarWidth: 'thin' }}>
              <table className="w-full text-sm">
                <thead className="thead-brand sticky top-0 z-10">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2.5">Product</th>
                    <th className="text-right font-semibold px-3 py-2.5">Units / 30d</th>
                    <th className="text-right font-semibold px-3 py-2.5">Speed /day</th>
                    <th className="text-right font-semibold px-3 py-2.5">In stock</th>
                    <th className="text-right font-semibold px-3 py-2.5">Days cover</th>
                    <th className="text-right font-semibold px-3 py-2.5">30-day revenue</th>
                    <th className="text-right font-semibold px-3 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.products.map((p) => (
                    <tr key={p.id} className="tr-hover border-t border-border/60 even:bg-muted/30">
                      <td className="px-3 py-2.5 font-medium">{p.name}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{p.units30.toLocaleString('en-GH')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{p.velocity}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{p.onHand.toLocaleString('en-GH')}{p.reorder > 0 && <span className="text-muted-foreground"> (min {p.reorder})</span>}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{p.daysCover === null ? '—' : p.daysCover}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatMoney(p.revenue30)}</td>
                      <td className="px-3 py-2.5 text-right">{statusBadge(p.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ============================== Model Registry (Task 75) ==============================

/** Add/edit form state — numbers stay strings until submit; empty = cleared. */
type ModelForm = {
  code: string; displayName: string; description: string; pricingType: string;
  inputPrice: string; outputPrice: string; temperature: string; temperatureNote: string;
  maxTokens: string; maxTokensNote: string; contextWindow: string; capabilities: string;
  isActive: boolean; isDefault: boolean;
};

const EMPTY_FORM: ModelForm = {
  code: '', displayName: '', description: '', pricingType: 'Paid',
  inputPrice: '', outputPrice: '', temperature: '0.7', temperatureNote: '',
  maxTokens: '2048', maxTokensNote: '', contextWindow: '131072', capabilities: '',
  isActive: true, isDefault: false,
};

const fmtInt = (n: number) => n.toLocaleString('en-US');
/** $ per 1M tokens: keeps up to 4 significant decimals, minimum two (0.075 → $0.075, 0.3 → $0.30). */
const fmtUsd = (n: number) => {
  let s = n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  if (/^\d+\.\d$/.test(s)) s += '0';
  return `$${s}`;
};

function ModelManager() {
  const { toast } = useToast();
  const { user, setView } = useApp();
  const canManage = can(user, 'integrations.manage');

  const [models, setModels] = useState<AiModelDto[]>([]);
  const [provider, setProvider] = useState<ModelsRes['provider'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AiModelDto | null>(null);
  const [form, setForm] = useState<ModelForm>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<AiModelDto | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestOutcome>>({});

  const set = <K extends keyof ModelForm>(k: K, v: ModelForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  const load = async () => {
    try {
      const res = await apiGet<ModelsRes>('/api/ai/models');
      setModels(res.items);
      setProvider(res.provider);
    } catch (err) {
      toast({ title: 'Could not load the model catalog', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const openAdd = () => { setEditing(null); setForm(EMPTY_FORM); setDialogOpen(true); };

  const openEdit = (m: AiModelDto) => {
    setEditing(m);
    setForm({
      code: m.code,
      displayName: m.displayName,
      description: m.description ?? '',
      pricingType: m.pricingType,
      inputPrice: m.inputPriceUsd === null ? '' : String(m.inputPriceUsd),
      outputPrice: m.outputPriceUsd === null ? '' : String(m.outputPriceUsd),
      temperature: String(m.temperature),
      temperatureNote: m.temperatureNote ?? '',
      maxTokens: String(m.maxTokens),
      maxTokensNote: m.maxTokensNote ?? '',
      contextWindow: String(m.contextWindow),
      capabilities: m.capabilities ?? '',
      isActive: m.isActive,
      isDefault: m.isDefault,
    });
    setDialogOpen(true);
  };

  /** Required numbers parse to a value or NaN; empty optional numbers clear. */
  const parseRequired = (v: string): number | undefined => {
    const t = v.trim();
    if (!t) return undefined;
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  };
  const parsePrice = (v: string): number | null | undefined => {
    const t = v.trim();
    if (!t) return null; // empty price = not applicable
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  };

  const save = async () => {
    if (saving) return;
    const code = form.code.trim();
    const displayName = form.displayName.trim();
    if (!code) { toast({ title: 'Model code is required.', variant: 'destructive' }); return; }
    if (!displayName) { toast({ title: 'Display name is required.', variant: 'destructive' }); return; }
    const inputPriceUsd = parsePrice(form.inputPrice);
    const outputPriceUsd = parsePrice(form.outputPrice);
    const temperature = parseRequired(form.temperature);
    const maxTokens = parseRequired(form.maxTokens);
    const contextWindow = parseRequired(form.contextWindow);
    if ([inputPriceUsd, outputPriceUsd, temperature, maxTokens, contextWindow].some((v) => Number.isNaN(v))) {
      toast({ title: 'One of the number fields is not a valid number.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const body = {
        code,
        displayName,
        description: form.description.trim() || null,
        pricingType: form.pricingType.trim() || undefined,
        inputPriceUsd: inputPriceUsd ?? null,
        outputPriceUsd: outputPriceUsd ?? null,
        temperature,
        temperatureNote: form.temperatureNote.trim() || null,
        maxTokens,
        maxTokensNote: form.maxTokensNote.trim() || null,
        contextWindow,
        capabilities: form.capabilities.trim() || null,
        isActive: form.isActive,
        isDefault: form.isDefault,
      };
      if (editing) await apiPatch(`/api/ai/models/${editing.id}`, body);
      else await apiPost('/api/ai/models', body);
      setDialogOpen(false);
      toast({ title: editing ? 'Model updated' : 'Model added', description: `${displayName} — ${code}` });
      await load();
    } catch (err) {
      toast({ title: 'Could not save the model', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const setDefault = async (m: AiModelDto) => {
    try {
      await apiPatch(`/api/ai/models/${m.id}`, { isDefault: true });
      toast({ title: `${m.displayName} is now the default`, description: 'It answers whenever no model is picked in the assistant.' });
      await load();
    } catch (err) {
      toast({ title: 'Could not set the default', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const toggleActive = async (m: AiModelDto) => {
    try {
      await apiPatch(`/api/ai/models/${m.id}`, { isActive: !m.isActive });
      toast({ title: m.isActive ? `${m.displayName} switched off` : `${m.displayName} switched on` });
      await load();
    } catch (err) {
      toast({ title: 'Could not change the model', description: errorMessage(err), variant: 'destructive' });
    }
  };

  /** Real end-to-end check: a one-word completion through the saved key. */
  const testModel = async (m: AiModelDto) => {
    if (testingId) return;
    setTestingId(m.id);
    try {
      const res = await apiPost<TestOutcome & { model: { displayName: string } }>('/api/ai/models/probe', { id: m.id });
      setTestResults((r) => ({ ...r, [m.id]: res }));
      if (res.ok) {
        toast({ title: `${m.displayName} replied`, description: `${((res.latencyMs ?? 0) / 1000).toFixed(1)}s — the key and model code work together.` });
      } else {
        toast({ title: `${m.displayName} failed the test`, description: res.message, variant: 'destructive' });
      }
      await load(); // lastUsedAt changed on success
    } catch (err) {
      toast({ title: 'The test could not run', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setTestingId(null);
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      const res = await apiDelete<{ id: string; promotedDefault: { id: string; code: string; displayName: string } | null }>(`/api/ai/models/${target.id}`);
      if (res.promotedDefault) {
        toast({ title: 'Model deleted', description: `${res.promotedDefault.displayName} is now the default model.` });
      } else {
        toast({ title: 'Model deleted' });
      }
      await load();
    } catch (err) {
      toast({ title: 'Delete failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  if (loading) return <Loading rows={6} />;

  const caps = (m: AiModelDto) => (m.capabilities ?? '').split(',').map((c) => c.trim()).filter(Boolean);

  return (
    <div className="space-y-4">
      {/* Provider status + Add model */}
      <Card>
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="h-10 w-10 shrink-0 rounded-lg bg-gradient-to-br from-navy-800 to-navy-950 flex items-center justify-center">
              <Cpu className="h-5 w-5 text-gold-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                Chat models
                <Badge2 tone={provider?.configured ? 'green' : 'amber'}>
                  {provider?.configured ? 'Provider connected' : 'No AI credential'}
                </Badge2>
              </p>
              <p className="text-xs text-muted-foreground mt-0.5 break-all">
                {provider?.configured
                  ? `Answers come from ${provider.kind} · ${provider.baseUrl}`
                  : 'Add your API key in Integrations → AI Provider, then the models here go live.'}
              </p>
            </div>
          </div>
          {canManage && (
            <div className="flex items-center gap-2 shrink-0">
              {!provider?.configured && (
                <Button variant="outline" size="sm" onClick={() => setView('integrations')}>
                  <Plug className="h-4 w-4 mr-1.5" />Integrations
                </Button>
              )}
              <Button size="sm" onClick={openAdd} className="bg-gradient-to-r from-gold-500 to-gold-600 text-navy-950 font-semibold hover:from-gold-400 hover:to-gold-500">
                <Plus className="h-4 w-4 mr-1" />Add model
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {!canManage && (
        <p className="text-xs text-muted-foreground -mt-1 px-1">
          You can review every model; adding, testing and choosing the default needs the <strong>Manage integrations</strong> permission.
        </p>
      )}

      {models.length === 0 ? (
        <EmptyState
          title="No models in your catalog"
          description="Add the model codes from your AI provider — e.g. openai/gpt-oss-20b on OpenRouter — one entry each with its pricing and behaviour, then pick the default that answers the assistant."
          action={canManage ? (
            <Button onClick={openAdd} className="bg-gradient-to-r from-gold-500 to-gold-600 text-navy-950 font-semibold hover:from-gold-400 hover:to-gold-500">
              <Plus className="h-4 w-4 mr-1.5" />Add your first model
            </Button>
          ) : undefined}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 stagger">
          {models.map((m) => {
            const capabilities = caps(m);
            return (
              <Card key={m.id} className={`flex flex-col ${m.isActive ? '' : 'opacity-70'}`}>
                <CardContent className="p-4 flex flex-col gap-3 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold truncate flex items-center gap-2 flex-wrap">
                        {m.displayName}
                        {m.isDefault && <Badge2 tone="gold">Default</Badge2>}
                        {!m.isActive && <Badge2 tone="slate">Off</Badge2>}
                      </p>
                      <p className="text-[11px] font-mono text-muted-foreground mt-0.5 truncate" title={m.code}>{m.code}</p>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Edit ${m.displayName}`} onClick={() => openEdit(m)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600 hover:text-rose-700" aria-label={`Delete ${m.displayName}`} onClick={() => setDeleteTarget(m)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge2 tone={/free/i.test(m.pricingType) ? 'green' : 'navy'}>{m.pricingType}</Badge2>
                    {(m.inputPriceUsd !== null || m.outputPriceUsd !== null) && (
                      <span className="text-[11px] text-muted-foreground">
                        {m.inputPriceUsd !== null && `${fmtUsd(m.inputPriceUsd)} / 1M in`}
                        {m.inputPriceUsd !== null && m.outputPriceUsd !== null && ' · '}
                        {m.outputPriceUsd !== null && `${fmtUsd(m.outputPriceUsd)} / 1M out`}
                      </span>
                    )}
                  </div>

                  {m.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2" title={m.description}>{m.description}</p>
                  )}

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border bg-muted/40 px-1.5 py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Context</p>
                      <p className="text-xs font-semibold tabular-nums">{fmtInt(m.contextWindow)}</p>
                    </div>
                    <div className="rounded-lg border bg-muted/40 px-1.5 py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Max tokens</p>
                      <p className="text-xs font-semibold tabular-nums">{fmtInt(m.maxTokens)}</p>
                    </div>
                    <div className="rounded-lg border bg-muted/40 px-1.5 py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Temp</p>
                      <p className="text-xs font-semibold tabular-nums">{m.temperature}</p>
                    </div>
                  </div>
                  {(m.temperatureNote || m.maxTokensNote) && (
                    <p className="text-[10px] text-muted-foreground -mt-1.5 leading-relaxed">
                      {m.temperatureNote && <>Temp guide: {m.temperatureNote}</>}
                      {m.temperatureNote && m.maxTokensNote && ' · '}
                      {m.maxTokensNote && <>Max tokens: {m.maxTokensNote}</>}
                    </p>
                  )}

                  {capabilities.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {capabilities.slice(0, 5).map((c) => (
                        <span key={c} className="text-[10px] rounded-full border px-2 py-0.5 bg-muted/50">{c}</span>
                      ))}
                      {capabilities.length > 5 && (
                        <span className="text-[10px] text-muted-foreground self-center">+{capabilities.length - 5}</span>
                      )}
                    </div>
                  )}

                  <div className="mt-auto pt-3 border-t flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-[10px] text-muted-foreground">
                      {m.lastUsedAt ? `Last used ${formatDate(m.lastUsedAt)}` : 'Never used'}
                    </p>
                    {canManage && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {!m.isDefault && (
                          <Button variant="outline" size="sm" className="h-7 text-xs" disabled={!m.isActive} onClick={() => void setDefault(m)}>
                            <Star className="h-3.5 w-3.5 mr-1" />Set default
                          </Button>
                        )}
                        <Button variant="outline" size="sm" className="h-7 text-xs" disabled={testingId !== null} onClick={() => void testModel(m)}>
                          {testingId === m.id ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <FlaskConical className="h-3.5 w-3.5 mr-1" />}
                          Test
                        </Button>
                        <label
                          className="flex items-center gap-1.5 text-xs cursor-pointer"
                          title={m.isDefault ? 'The default model stays on — point the default elsewhere first.' : undefined}
                        >
                          <Switch
                            checked={m.isActive}
                            disabled={m.isDefault || testingId !== null}
                            onCheckedChange={() => void toggleActive(m)}
                            aria-label={`Switch ${m.displayName} on or off`}
                          />
                          On
                        </label>
                      </div>
                    )}
                  </div>

                  {testResults[m.id] && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-xs leading-relaxed break-words ${
                        testResults[m.id].ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                          : 'border-rose-200 bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
                      }`}
                      role="status"
                    >
                      {testResults[m.id].ok
                        ? `Replied “${testResults[m.id].preview}” in ${((testResults[m.id].latencyMs ?? 0) / 1000).toFixed(1)}s`
                        : testResults[m.id].message}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add / Edit dialog — fields mirror the owner's model-spec sheet */}
      <Dialog open={dialogOpen} onOpenChange={(o) => { if (!saving) setDialogOpen(o); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.displayName}` : 'Add a chat model'}</DialogTitle>
            <DialogDescription>
              Fill the model sheet exactly as your provider lists it — e.g. OpenRouter shows codes like
              <span className="font-mono"> openai/gpt-oss-20b</span> with USD pricing per 1M tokens.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="m-code">Model code *</Label>
              <Input id="m-code" value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="openai/gpt-oss-20b" className="bg-background font-mono text-xs" />
              <p className="text-[10px] text-muted-foreground">The exact model id your API expects.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-name">Display name *</Label>
              <Input id="m-name" value={form.displayName} onChange={(e) => set('displayName', e.target.value)} placeholder="GPT-OSS 20B" className="bg-background" />
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <Label htmlFor="m-desc">Description</Label>
              <Textarea id="m-desc" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="What this model is good at, in one or two sentences…" className="bg-background resize-none" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-pricing">Pricing type</Label>
              <Input id="m-pricing" value={form.pricingType} onChange={(e) => set('pricingType', e.target.value)} placeholder="Paid · Free (rate-limited)" className="bg-background" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="m-in">Input $/1M</Label>
                <Input id="m-in" type="number" min="0" step="0.001" value={form.inputPrice} onChange={(e) => set('inputPrice', e.target.value)} placeholder="0.075" className="bg-background" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="m-out">Output $/1M</Label>
                <Input id="m-out" type="number" min="0" step="0.001" value={form.outputPrice} onChange={(e) => set('outputPrice', e.target.value)} placeholder="0.30" className="bg-background" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="m-temp">Temperature (0–2)</Label>
                <Input id="m-temp" type="number" min="0" max="2" step="0.1" value={form.temperature} onChange={(e) => set('temperature', e.target.value)} className="bg-background" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="m-ctx">Context window (tokens)</Label>
                <Input id="m-ctx" type="number" min="1024" step="1024" value={form.contextWindow} onChange={(e) => set('contextWindow', e.target.value)} className="bg-background" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-tempnote">Temperature guide</Label>
              <Input id="m-tempnote" value={form.temperatureNote} onChange={(e) => set('temperatureNote', e.target.value)} placeholder="0.2 (clinical/docs) · 0.7 (general chat)" className="bg-background" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-max">Max tokens per reply</Label>
              <Input id="m-max" type="number" min="64" step="64" value={form.maxTokens} onChange={(e) => set('maxTokens', e.target.value)} className="bg-background" />
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <Label htmlFor="m-maxnote">Max tokens guide</Label>
              <Input id="m-maxnote" value={form.maxTokensNote} onChange={(e) => set('maxTokensNote', e.target.value)} placeholder="65536 (API max completion) · suggested default: 1024–2048" className="bg-background" />
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <Label htmlFor="m-caps">Capabilities</Label>
              <Input id="m-caps" value={form.capabilities} onChange={(e) => set('capabilities', e.target.value)} placeholder="Text in/out, Reasoning, Tool calling, Structured JSON…" className="bg-background" />
              <p className="text-[10px] text-muted-foreground">Comma-separated — shown as chips on the model card.</p>
            </div>
            <div className="sm:col-span-2 flex flex-col sm:flex-row gap-4 pt-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isActive} onCheckedChange={(v) => set('isActive', v)} disabled={!!editing?.isDefault} aria-label="Model active" />
                Active
                {editing?.isDefault && <span className="text-xs text-muted-foreground">(the default model stays on)</span>}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isDefault} onCheckedChange={(v) => set('isDefault', v)} disabled={!!editing?.isDefault} aria-label="Use as the default model" />
                Use as the default model
              </label>
              {!editing && models.length === 0 && (
                <span className="text-xs text-muted-foreground">The first model automatically becomes the default.</span>
              )}
            </div>
          </div>
          <DialogFooter className="mt-2">
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving} className="bg-gradient-to-r from-gold-500 to-gold-600 text-navy-950 font-semibold hover:from-gold-400 hover:to-gold-500">
              {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {editing ? 'Save changes' : 'Add model'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Delete this model?"
        description={`“${deleteTarget?.displayName ?? ''}” (${deleteTarget?.code ?? ''}) will be removed from your catalog.${deleteTarget?.isDefault ? ' It is your default — another active model takes over automatically.' : ''}`}
        confirmLabel="Delete"
        destructive
        onConfirm={doDelete}
      />
    </div>
  );
}

// ============================== Module ==============================

export default function AiModule() {
  return (
    // `relative` contains any absolutely-positioned descendant (sr-only labels in
    // the studio/composer forms) so it can never land outside the app shell and
    // make the document scrollable. The lg:h-full + flex chain makes every tab
    // viewport-contained on desktop: the Assistant chat pins its composer and
    // scrolls only the message list, while Forecast/Studio scroll inside their
    // tab pane — tall content must never overflow this forced-height box or it
    // paints over <main>'s bottom padding and sticks to the footer.
    // Slim PageHeader (like every other module) instead of a tall gradient hero —
    // the hero + tabs + chat header stacked into ~220px of bars before any chat
    // content, squeezing the message list and history panel to a sliver.
    <div className="relative lg:h-full lg:flex lg:flex-col">
      <PageHeader
        title="AI Assistant, Models & Creative Studio"
        description="Your business copilot — grounded in your live sales, stock and customer records — with a managed catalog of AI models, a 30-day forecast and a promo-art studio."
      />

      <Tabs defaultValue="assistant" className="lg:flex-1 lg:min-h-0">
        {/* Scrollable on small screens — four labelled tabs exceed 390px.
            No mb here: the Tabs root already gaps list↔content (gap-2). */}
        <TabsList className="shrink-0 max-w-full overflow-x-auto">
          <TabsTrigger value="assistant"><MessageSquare className="h-4 w-4 mr-1.5" />Assistant</TabsTrigger>
          <TabsTrigger value="models"><Cpu className="h-4 w-4 mr-1.5" />Models</TabsTrigger>
          <TabsTrigger value="forecast"><LineChart className="h-4 w-4 mr-1.5" />Forecasting &amp; Insights</TabsTrigger>
          <TabsTrigger value="studio"><Wand2 className="h-4 w-4 mr-1.5" />Creative Studio</TabsTrigger>
        </TabsList>
        {/* Assistant: min-h-0 lets the chat grid shrink to the tab area so the
            composer stays pinned. Forecast/Studio/Models: their tall natural-flow
            content must scroll INSIDE the tab pane on desktop — without the
            internal scroller it overflows the module's forced lg:h-full box and
            paints over <main>'s bottom padding, ending up flush against the
            footer (user-reported "stuck to footer"). Mobile keeps natural flow
            and scrolls in <main> as before. */}
        <TabsContent value="assistant" className="min-h-0"><AssistantChat /></TabsContent>
        <TabsContent value="models" className="lg:min-h-0 lg:overflow-y-auto [scrollbar-width:thin]"><ModelManager /></TabsContent>
        <TabsContent value="forecast" className="lg:min-h-0 lg:overflow-y-auto [scrollbar-width:thin]"><ForecastSection /></TabsContent>
        <TabsContent value="studio" className="lg:min-h-0 lg:overflow-y-auto [scrollbar-width:thin]"><CreativeStudio /></TabsContent>
      </Tabs>
    </div>
  );
}
