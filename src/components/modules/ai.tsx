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
import { Loading, EmptyState, formatDate, ConfirmDialog, Badge2 } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  Sparkles, Send, Plus, Trash2, Pencil, Check, X, MessageSquare, Wand2, Download, Loader2,
  TrendingUp, Package, Users, Wallet, AlertTriangle, Megaphone, Bot, History,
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
      toast({ title: 'The assistant could not reply', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  // Keep the newest message in view.
  useEffect(() => {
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
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      {/* Conversations sidebar */}
      <Card className="hidden lg:flex flex-col max-h-[calc(100vh-18rem)] min-h-[480px]">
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

      {/* Chat pane */}
      <Card className="flex flex-col overflow-hidden">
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
            <div className="h-full flex flex-col items-center justify-center text-center py-8 px-2">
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

// ============================== Module ==============================

export default function AiModule() {
  const { user } = useApp();
  return (
    <div>
      {/* Hero */}
      <div className="rounded-xl bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 border border-gold-500/50 p-5 mb-4 text-white shadow-md">
        <div className="flex items-start gap-4">
          <div className="h-12 w-12 shrink-0 rounded-xl bg-gold-500 flex items-center justify-center shadow-md">
            <Sparkles className="h-6 w-6 text-navy-950" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">AI Assistant &amp; Creative Studio</h1>
            <p className="text-sm text-white/75 mt-0.5">
              Your business copilot — it reads live sales, stock, expiry and customer records before every answer — plus a text-to-image studio for promo artwork.
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              <Badge2 tone="gold">Grounded in live data</Badge2>
              <Badge2 tone="sky">Saved history</Badge2>
              <Badge2 tone="green">Image studio</Badge2>
              {user?.branchId && <Badge2 tone="slate">Scoped to your branch</Badge2>}
            </div>
          </div>
        </div>
      </div>

      <Tabs defaultValue="assistant">
        <TabsList className="mb-4">
          <TabsTrigger value="assistant"><MessageSquare className="h-4 w-4 mr-1.5" />Assistant</TabsTrigger>
          <TabsTrigger value="studio"><Wand2 className="h-4 w-4 mr-1.5" />Creative Studio</TabsTrigger>
        </TabsList>
        <TabsContent value="assistant"><AssistantChat /></TabsContent>
        <TabsContent value="studio"><CreativeStudio /></TabsContent>
      </Tabs>
    </div>
  );
}
