'use client';
// Repent Enterprise — AI Assistant & Creative Studio.
// A business copilot chat grounded in LIVE data (sales, inventory, customers —
// computed server-side per message) with persisted conversations, plus a
// text-to-image studio for promo art with a shared org gallery.
// Developed and Powered by KINGTECH PLC.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { apiGet, apiPost, apiPatch, apiDelete, errorMessage } from '@/lib/api-client';
import { useApp } from '../app/store';
import { Loading, EmptyState, formatDate, ConfirmDialog, Badge2, StatCard, formatMoney } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, XAxis, YAxis,
} from 'recharts';
import { useToast } from '@/hooks/use-toast';
import {
  Sparkles, Send, Plus, Trash2, Pencil, Check, X, MessageSquare, Wand2, Download, Loader2,
  TrendingUp, Package, Users, Wallet, AlertTriangle, Megaphone, Bot, History,
  CalendarRange, Activity, RotateCw, LineChart,
} from 'lucide-react';

type Conversation = { id: string; title: string; createdAt: string; updatedAt: string };
type Msg = { id: string; role: string; content: string; createdAt: string };
type ImgMeta = { id: string; prompt: string; size: string; createdAt: string };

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

/** Modest markdown styling for assistant replies. */
const MD = {
  p: ({ node, ...props }: any) => <p className="mb-2 last:mb-0 leading-relaxed" {...props} />,
  ul: ({ node, ...props }: any) => <ul className="mb-2 last:mb-0 list-disc pl-5 space-y-1" {...props} />,
  ol: ({ node, ...props }: any) => <ol className="mb-2 last:mb-0 list-decimal pl-5 space-y-1" {...props} />,
  li: ({ node, ...props }: any) => <li className="leading-relaxed" {...props} />,
  strong: ({ node, ...props }: any) => <strong className="font-semibold text-navy-800 dark:text-gold-300" {...props} />,
  code: ({ node, ...props }: any) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...props} />,
};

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
      const res = await apiPost<{ conversationId: string; reply: string }>('/api/ai/chat', {
        conversationId: activeId, message,
      });
      setActiveId(res.conversationId);
      setMessages((ms) => [...ms, { id: `a-${Date.now()}`, role: 'assistant', content: res.reply, createdAt: new Date().toISOString() }]);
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
        <div className="shrink-0 bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 border-b border-gold-500/50 px-4 sm:px-5 py-3 flex items-center gap-3">
          <div className="h-9 w-9 shrink-0 rounded-lg bg-gold-500 flex items-center justify-center"><Bot className="h-5 w-5 text-navy-950" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-white truncate">{activeTitle}</p>
            <p className="text-xs text-white/70">Grounded in your live sales, inventory &amp; customer data</p>
          </div>
          <div className="hidden sm:block"><Badge2 tone="gold">AI</Badge2></div>
        </div>

        {/* Mobile conversation picker */}
        <div className="lg:hidden flex items-center gap-2 px-3 py-2 border-b">
          <Select value={activeId ?? 'new'} onValueChange={(v) => (v === 'new' ? newChat() : void open(v))}>
            <SelectTrigger className="bg-background flex-1" aria-label="Conversation"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="new">＋ New conversation</SelectItem>
              {conversations.map((c) => <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>)}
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
                  <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-bl-sm bg-card border px-4 py-3 text-sm shadow-sm break-words">
                    <ReactMarkdown components={MD}>{m.content}</ReactMarkdown>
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
              <div className="text-sm"><ReactMarkdown components={MD}>{narrative}</ReactMarkdown></div>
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

// ============================== Module ==============================

export default function AiModule() {
  const { user } = useApp();
  return (
    // `relative` contains any absolutely-positioned descendant (sr-only labels in
    // the studio/composer forms) so it can never land outside the app shell and
    // make the document scrollable. The lg:h-full + flex chain lets the Assistant
    // tab fill the viewport (composer pinned, only the message list scrolls) while
    // the Forecast/Studio tabs keep natural flow and scroll in <main> as before.
    <div className="relative lg:h-full lg:flex lg:flex-col">
      {/* Hero */}
      <div className="shrink-0 rounded-xl bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 border border-gold-500/50 p-5 mb-4 text-white shadow-md">
        <div className="flex items-start gap-4">
          <div className="h-12 w-12 shrink-0 rounded-xl bg-gold-500 flex items-center justify-center shadow-md">
            <Sparkles className="h-6 w-6 text-navy-950" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">AI Assistant, Forecasting &amp; Creative Studio</h1>
            <p className="text-sm text-white/75 mt-0.5">
              Your business copilot — it reads live sales, stock, expiry and customer records before every answer — plus a 30-day sales forecast with AI-written insights and a text-to-image studio for promo artwork.
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              <Badge2 tone="gold">Grounded in live data</Badge2>
              <Badge2 tone="green">Sales forecasting</Badge2>
              <Badge2 tone="sky">Saved history</Badge2>
              <Badge2 tone="slate">Image studio</Badge2>
              {user?.branchId && <Badge2 tone="slate">Scoped to your branch</Badge2>}
            </div>
          </div>
        </div>
      </div>

      <Tabs defaultValue="assistant" className="lg:flex-1 lg:min-h-0">
        {/* Scrollable on small screens — three labelled tabs exceed 390px. */}
        <TabsList className="shrink-0 mb-4 max-w-full overflow-x-auto">
          <TabsTrigger value="assistant"><MessageSquare className="h-4 w-4 mr-1.5" />Assistant</TabsTrigger>
          <TabsTrigger value="forecast"><LineChart className="h-4 w-4 mr-1.5" />Forecasting &amp; Insights</TabsTrigger>
          <TabsTrigger value="studio"><Wand2 className="h-4 w-4 mr-1.5" />Creative Studio</TabsTrigger>
        </TabsList>
        {/* min-h-0 (assistant only): lets the chat grid shrink to the tab area so the
            composer stays pinned; the other tabs keep min-height:auto so their tall
            content overflows into <main> and scrolls there as before. */}
        <TabsContent value="assistant" className="min-h-0"><AssistantChat /></TabsContent>
        <TabsContent value="forecast"><ForecastSection /></TabsContent>
        <TabsContent value="studio"><CreativeStudio /></TabsContent>
      </Tabs>
    </div>
  );
}
