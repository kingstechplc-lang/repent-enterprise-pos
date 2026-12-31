'use client';
// Repent Enterprise — Website & Content module, part 2 (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// FAQ / testimonial curators, the contact-form INBOX (with a full read view
// and NEW/READ/ARCHIVED workflow), and the newsletter subscriber list with an
// honest copy-out. Shared by src/components/modules/site-content.tsx.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api-client';
import { Badge2, ConfirmDialog, DataTable, Field, FormDialog, type Column, formatDate } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import {
  BadgeCheck, Eye, EyeOff, Inbox, Mail, MessageSquareOff, Pencil, Phone, Plus, Star, Trash2, Users,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Types (mirror the API payloads — kept local so this client module never
// imports the server-only content service)
// ---------------------------------------------------------------------------

export type FaqRow = { id: string; question: string; answer: string; sortOrder: number; isActive: boolean };
export type TestimonialRow = {
  id: string; name: string; area: string; quote: string; rating: number; sortOrder: number; isActive: boolean;
};
export type MessageRow = {
  id: string; name: string; email: string; phone: string; subject: string; message: string;
  status: 'NEW' | 'READ' | 'ARCHIVED'; createdAt: string;
};
export type SubscriberRow = {
  id: string; email: string; name: string; source: string; unsubscribedAt: string | null; createdAt: string;
};

// ---------------------------------------------------------------------------
// FAQs panel
// ---------------------------------------------------------------------------

export function FaqsPanel({ canManage, onChanged }: { canManage: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<FaqRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<FaqRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<FaqRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: FaqRow[] }>('/api/site/faqs');
      setRows(d.items ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggleActive = async (f: FaqRow) => {
    try {
      await apiPatch(`/api/site/faqs/${f.id}`, { isActive: !f.isActive });
      toast({ title: f.isActive ? 'FAQ hidden from the site' : 'FAQ live on the site', description: f.question.slice(0, 80) });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not update FAQ', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const remove = async (f: FaqRow) => {
    try {
      await apiDelete(`/api/site/faqs/${f.id}`);
      toast({ title: 'FAQ deleted' });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not delete FAQ', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setConfirmDelete(null);
    }
  };

  const columns: Column<FaqRow>[] = [
    {
      key: 'question', header: 'Question', render: (f) => (
        <div className="min-w-0 max-w-[420px]">
          <p className="font-medium">{f.question}</p>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{f.answer}</p>
        </div>
      ),
    },
    { key: 'order', header: 'Order', className: 'hidden sm:table-cell w-20', render: (f) => <span className="text-sm tabular-nums">{f.sortOrder}</span> },
    {
      key: 'status', header: 'Status', render: (f) =>
        f.isActive ? <Badge2 tone="green">on site</Badge2> : <Badge2 tone="slate">hidden</Badge2>,
    },
    {
      key: 'actions', header: '', className: 'text-right', render: (f) => canManage ? (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Edit FAQ: ${f.question.slice(0, 40)}`} onClick={() => setEditing(f)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" aria-label={f.isActive ? `Hide FAQ: ${f.question.slice(0, 40)}` : `Show FAQ: ${f.question.slice(0, 40)}`} onClick={() => void toggleActive(f)}>
            {f.isActive ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Delete FAQ: ${f.question.slice(0, 40)}`} onClick={() => setConfirmDelete(f)}>
            <Trash2 className="h-4 w-4 text-rose-600" />
          </Button>
        </div>
      ) : null,
    },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted-foreground">
          These questions render in the website&apos;s FAQ accordion <strong>and</strong> its structured FAQ schema — hide a row and it drops out of both.
        </p>
        {canManage && (
          <Button onClick={() => setCreating(true)} size="sm"><Plus className="h-4 w-4 mr-1" /> Add FAQ</Button>
        )}
      </div>
      <DataTable
        columns={columns} rows={rows} loading={loading}
        empty={<div className="flex flex-col items-center justify-center gap-2 py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <MessageSquareOff className="h-9 w-9 text-muted-foreground/50" />
          <p className="font-medium">No FAQs yet</p>
          <p className="text-sm text-muted-foreground">The website falls back to its designed default questions. Write your own to replace them.</p>
        </div>}
      />
      <FaqDialog open={creating} onOpenChange={setCreating} onSaved={load} onChanged={onChanged} />
      <FaqDialog open={!!editing} existing={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={load} onChanged={onChanged} />
      <ConfirmDialog
        open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Delete FAQ?"
        description={confirmDelete ? `"${confirmDelete.question}" will disappear from the website immediately.` : ''}
        confirmLabel="Delete" destructive
        onConfirm={() => confirmDelete ? remove(confirmDelete) : Promise.resolve()}
      />
    </div>
  );
}

function FaqDialog({ existing, open, onOpenChange, onSaved, onChanged }: {
  existing?: FaqRow | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setQuestion(existing?.question ?? '');
      setAnswer(existing?.answer ?? '');
      setSortOrder(existing?.sortOrder ?? 0);
      setIsActive(existing?.isActive ?? true);
    }
  }, [open, existing]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (existing) {
        await apiPatch(`/api/site/faqs/${existing.id}`, { question, answer, sortOrder, isActive });
        toast({ title: 'FAQ updated' });
      } else {
        await apiPost('/api/site/faqs', { question, answer, sortOrder, isActive });
        toast({ title: 'FAQ added' });
      }
      onOpenChange(false);
      onSaved();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save FAQ', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title={existing ? 'Edit FAQ' : 'New FAQ'}
      description="Shown in the website's FAQ section and its Google FAQ schema."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || question.trim().length === 0 || answer.trim().length === 0}>
            {busy ? 'Saving…' : existing ? 'Save changes' : 'Add FAQ'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Question" required>
          <Input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} placeholder="e.g. Do you deliver outside Accra?" />
        </Field>
        <Field label="Answer" required hint="Plain sentences — one block, shown under the question.">
          <Textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={5} maxLength={2000} />
        </Field>
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-3">
            <Switch checked={isActive} onCheckedChange={setIsActive} id="faq-active" />
            <Label htmlFor="faq-active" className="text-sm font-normal">Visible on the website</Label>
          </div>
          <Field label="Order">
            <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value) || 0)} className="w-24" />
          </Field>
        </div>
      </div>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Testimonials panel
// ---------------------------------------------------------------------------

export function TestimonialsPanel({ canManage, onChanged }: { canManage: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<TestimonialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<TestimonialRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<TestimonialRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: TestimonialRow[] }>('/api/site/testimonials');
      setRows(d.items ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggleActive = async (t: TestimonialRow) => {
    try {
      await apiPatch(`/api/site/testimonials/${t.id}`, { isActive: !t.isActive });
      toast({ title: t.isActive ? 'Testimonial hidden' : 'Testimonial live', description: t.name });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not update testimonial', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const remove = async (t: TestimonialRow) => {
    try {
      await apiDelete(`/api/site/testimonials/${t.id}`);
      toast({ title: 'Testimonial deleted' });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not delete testimonial', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setConfirmDelete(null);
    }
  };

  const columns: Column<TestimonialRow>[] = [
    {
      key: 'name', header: 'Customer', render: (t) => (
        <div className="min-w-0 max-w-[380px]">
          <p className="font-medium">{t.name}{t.area ? <span className="font-normal text-muted-foreground"> · {t.area}</span> : null}</p>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">&ldquo;{t.quote}&rdquo;</p>
        </div>
      ),
    },
    {
      key: 'rating', header: 'Stars', className: 'hidden sm:table-cell', render: (t) => (
        <span className="inline-flex items-center gap-0.5 text-gold-500" title={`${t.rating} out of 5`}>
          {Array.from({ length: t.rating }).map((_, i) => <Star key={i} className="h-3.5 w-3.5 fill-gold-500" />)}
        </span>
      ),
    },
    { key: 'order', header: 'Order', className: 'hidden md:table-cell w-20', render: (t) => <span className="text-sm tabular-nums">{t.sortOrder}</span> },
    {
      key: 'status', header: 'Status', render: (t) =>
        t.isActive ? <Badge2 tone="green">on site</Badge2> : <Badge2 tone="slate">hidden</Badge2>,
    },
    {
      key: 'actions', header: '', className: 'text-right', render: (t) => canManage ? (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Edit testimonial from ${t.name}`} onClick={() => setEditing(t)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" aria-label={t.isActive ? `Hide testimonial from ${t.name}` : `Show testimonial from ${t.name}`} onClick={() => void toggleActive(t)}>
            {t.isActive ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Delete testimonial from ${t.name}`} onClick={() => setConfirmDelete(t)}>
            <Trash2 className="h-4 w-4 text-rose-600" />
          </Button>
        </div>
      ) : null,
    },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted-foreground">
          The &ldquo;Kind words&rdquo; cards on the website — record real customer words only; the star count you enter is what renders.
        </p>
        {canManage && (
          <Button onClick={() => setCreating(true)} size="sm"><Plus className="h-4 w-4 mr-1" /> Add testimonial</Button>
        )}
      </div>
      <DataTable
        columns={columns} rows={rows} loading={loading}
        empty={<div className="flex flex-col items-center justify-center gap-2 py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <Star className="h-9 w-9 text-muted-foreground/50" />
          <p className="font-medium">No testimonials yet</p>
          <p className="text-sm text-muted-foreground">The website falls back to its designed default reviews. Add real customer words to replace them.</p>
        </div>}
      />
      <TestimonialDialog open={creating} onOpenChange={setCreating} onSaved={load} onChanged={onChanged} />
      <TestimonialDialog open={!!editing} existing={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={load} onChanged={onChanged} />
      <ConfirmDialog
        open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Delete testimonial?"
        description={confirmDelete ? `The words of ${confirmDelete.name} will disappear from the website immediately.` : ''}
        confirmLabel="Delete" destructive
        onConfirm={() => confirmDelete ? remove(confirmDelete) : Promise.resolve()}
      />
    </div>
  );
}

function TestimonialDialog({ existing, open, onOpenChange, onSaved, onChanged }: {
  existing?: TestimonialRow | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [quote, setQuote] = useState('');
  const [rating, setRating] = useState(5);
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName(existing?.name ?? '');
      setArea(existing?.area ?? '');
      setQuote(existing?.quote ?? '');
      setRating(existing?.rating ?? 5);
      setSortOrder(existing?.sortOrder ?? 0);
      setIsActive(existing?.isActive ?? true);
    }
  }, [open, existing]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (existing) {
        await apiPatch(`/api/site/testimonials/${existing.id}`, { name, area, quote, rating, sortOrder, isActive });
        toast({ title: 'Testimonial updated' });
      } else {
        await apiPost('/api/site/testimonials', { name, area, quote, rating, sortOrder, isActive });
        toast({ title: 'Testimonial added' });
      }
      onOpenChange(false);
      onSaved();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save testimonial', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title={existing ? 'Edit testimonial' : 'New testimonial'}
      description="A real customer's words — shown with their name and the stars you record."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || name.trim().length === 0 || quote.trim().length === 0}>
            {busy ? 'Saving…' : existing ? 'Save changes' : 'Add testimonial'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Customer name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Ama Mensah" />
          </Field>
          <Field label="Area / city">
            <Input value={area} onChange={(e) => setArea(e.target.value)} maxLength={60} placeholder="e.g. Accra" />
          </Field>
        </div>
        <Field label="Their words" required>
          <Textarea value={quote} onChange={(e) => setQuote(e.target.value)} rows={4} maxLength={600} />
        </Field>
        <div className="flex flex-wrap items-center gap-6">
          <Field label="Stars (1–5)">
            <Input type="number" min={1} max={5} value={rating} onChange={(e) => setRating(Math.min(5, Math.max(1, Number(e.target.value) || 5)))} className="w-24" />
          </Field>
          <Field label="Order">
            <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value) || 0)} className="w-24" />
          </Field>
          <div className="flex items-center gap-3">
            <Switch checked={isActive} onCheckedChange={setIsActive} id="tst-active" />
            <Label htmlFor="tst-active" className="text-sm font-normal">Visible on the website</Label>
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Inbox panel
// ---------------------------------------------------------------------------

export function InboxPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'NEW' | 'READ' | 'ARCHIVED' | 'ALL'>('NEW');
  const [viewing, setViewing] = useState<MessageRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = filter === 'ALL' ? '' : `?status=${filter}`;
      const d = await apiGet<{ items: MessageRow[] }>(`/api/site/inbox${qs}`);
      setRows(d.items ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  // Opening a NEW message marks it READ (the natural workflow: read = handled).
  const openMessage = async (m: MessageRow) => {
    setViewing(m);
    if (m.status === 'NEW' && canManage) {
      try {
        const updated = await apiPatch<MessageRow>(`/api/site/inbox/${m.id}`, { status: 'READ' });
        setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      } catch { /* view still opens; status sync is best-effort */ }
    }
  };

  const setStatus = async (m: MessageRow, status: MessageRow['status']) => {
    try {
      const updated = await apiPatch<MessageRow>(`/api/site/inbox/${m.id}`, { status });
      setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setViewing((v) => (v && v.id === updated.id ? updated : v));
      toast({ title: status === 'ARCHIVED' ? 'Message archived' : status === 'NEW' ? 'Marked as new' : 'Marked as read' });
    } catch (err) {
      toast({ title: 'Could not update message', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const remove = async (m: MessageRow) => {
    try {
      await apiDelete(`/api/site/inbox/${m.id}`);
      setRows((prev) => prev.filter((r) => r.id !== m.id));
      setViewing(null);
      toast({ title: 'Message deleted' });
    } catch (err) {
      toast({ title: 'Could not delete message', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const columns: Column<MessageRow>[] = [
    {
      key: 'name', header: 'From', render: (m) => (
        <div className="min-w-0 max-w-[260px]">
          <p className={`font-medium ${m.status === 'NEW' ? 'font-bold' : ''}`}>{m.name}</p>
          {m.email && <p className="truncate text-xs text-muted-foreground">{m.email}</p>}
          {m.phone && !m.email && <p className="truncate text-xs text-muted-foreground">{m.phone}</p>}
        </div>
      ),
    },
    {
      key: 'subject', header: 'Subject / message', render: (m) => (
        <div className="min-w-0 max-w-[420px]">
          {m.subject && <p className={`text-sm font-semibold ${m.status === 'NEW' ? 'font-bold' : ''}`}>{m.subject}</p>}
          <p className="truncate text-xs text-muted-foreground">{m.message}</p>
        </div>
      ),
    },
    { key: 'when', header: 'Received', className: 'hidden md:table-cell', render: (m) => <span className="text-xs text-muted-foreground">{formatDate(m.createdAt)}</span> },
    {
      key: 'status', header: 'Status', render: (m) =>
        m.status === 'NEW' ? <Badge2 tone="gold">new</Badge2> : m.status === 'READ' ? <Badge2 tone="sky">read</Badge2> : <Badge2 tone="slate">archived</Badge2>,
    },
    {
      key: 'actions', header: '', className: 'text-right', render: (m) => (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Open message from ${m.name}`} onClick={() => void openMessage(m)}>
            <Inbox className="h-4 w-4" />
          </Button>
          {canManage && (
            <Button variant="ghost" size="icon" aria-label={`Archive message from ${m.name}`} onClick={() => void setStatus(m, 'ARCHIVED')}>
              <BadgeCheck className="h-4 w-4" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  const countNew = rows.filter((r) => r.status === 'NEW').length;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['NEW', 'READ', 'ARCHIVED', 'ALL'] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
              {f === 'NEW' ? `New${countNew && filter === 'NEW' ? ` (${rows.length})` : ''}` : f === 'READ' ? 'Read' : f === 'ARCHIVED' ? 'Archived' : 'All'}
            </Button>
          ))}
        </div>
        <p className="text-[13px] text-muted-foreground">Every submission from the website&apos;s contact form lands here.</p>
      </div>
      <DataTable
        columns={columns} rows={rows} loading={loading}
        empty={<div className="flex flex-col items-center justify-center gap-2 py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <Mail className="h-9 w-9 text-muted-foreground/50" />
          <p className="font-medium">{filter === 'NEW' ? 'No new messages' : 'Nothing here'}</p>
          <p className="text-sm text-muted-foreground">When visitors write through the website&apos;s contact form, their messages appear in this inbox.</p>
        </div>}
      />
      <FormDialog
        open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}
        title={viewing ? `Message from ${viewing.name}` : ''}
        description={viewing ? `Received ${formatDate(viewing.createdAt)}` : ''}
        wide
        footer={
          viewing && canManage ? (
            <div className="flex flex-wrap gap-2 justify-end">
              {viewing.email && (
                <Button variant="outline" asChild>
                  <a href={`mailto:${viewing.email}?subject=${encodeURIComponent(`Re: ${viewing.subject || 'your message'}`)}`}>
                    <Mail className="h-4 w-4 mr-1" /> Reply by email
                  </a>
                </Button>
              )}
              {viewing.phone && (
                <Button variant="outline" asChild>
                  <a href={`tel:${viewing.phone.replace(/\s+/g, '')}`}><Phone className="h-4 w-4 mr-1" /> Call back</a>
                </Button>
              )}
              {viewing.status !== 'ARCHIVED' && (
                <Button variant="outline" onClick={() => void setStatus(viewing, 'ARCHIVED')}>Archive</Button>
              )}
              <Button variant="destructive" onClick={() => void remove(viewing)}><Trash2 className="h-4 w-4 mr-1" /> Delete</Button>
            </div>
          ) : undefined
        }
      >
        {viewing && (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
              <p><span className="font-semibold">From:</span> {viewing.name}</p>
              {viewing.email && <p><span className="font-semibold">Email:</span> <a className="text-emerald-700 hover:underline" href={`mailto:${viewing.email}`}>{viewing.email}</a></p>}
              {viewing.phone && <p><span className="font-semibold">Phone:</span> {viewing.phone}</p>}
              {viewing.subject && <p><span className="font-semibold">Subject:</span> {viewing.subject}</p>}
            </div>
            <p className="whitespace-pre-wrap rounded-lg border p-4 text-sm leading-relaxed">{viewing.message}</p>
          </div>
        )}
      </FormDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Subscribers panel
// ---------------------------------------------------------------------------

export function SubscribersPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<SubscriberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState<SubscriberRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: SubscriberRow[] }>('/api/site/subscribers');
      setRows(d.items ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const active = useMemo(() => rows.filter((r) => !r.unsubscribedAt), [rows]);
  const optedOut = rows.length - active.length;

  const copyEmails = async () => {
    if (active.length === 0) return;
    const text = active.map((r) => r.email).join(', ');
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: 'Emails copied', description: `${active.length} active subscriber${active.length === 1 ? '' : 's'} — paste them into your email tool.` });
    } catch {
      toast({ title: 'Copy failed', description: 'Your browser blocked clipboard access — select them from the table instead.', variant: 'destructive' });
    }
  };

  const remove = async (s: SubscriberRow) => {
    try {
      await apiDelete(`/api/site/subscribers/${s.id}`);
      setRows((prev) => prev.filter((r) => r.id !== s.id));
      toast({ title: 'Subscriber removed' });
    } catch (err) {
      toast({ title: 'Could not remove subscriber', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setConfirmDelete(null);
    }
  };

  const columns: Column<SubscriberRow>[] = [
    {
      key: 'email', header: 'Subscriber', render: (s) => (
        <div className="min-w-0">
          <p className="font-medium">{s.email}</p>
          {s.name && <p className="text-xs text-muted-foreground">{s.name}</p>}
        </div>
      ),
    },
    { key: 'source', header: 'Signed up from', className: 'hidden md:table-cell', render: (s) => <span className="text-xs text-muted-foreground">{s.source}</span> },
    { key: 'when', header: 'Since', className: 'hidden sm:table-cell', render: (s) => <span className="text-xs text-muted-foreground">{formatDate(s.createdAt, false)}</span> },
    {
      key: 'status', header: 'Status', render: (s) =>
        s.unsubscribedAt
          ? <Badge2 tone="slate" title={`Opted out ${formatDate(s.unsubscribedAt, false)}`}>opted out</Badge2>
          : <Badge2 tone="green">active</Badge2>,
    },
    {
      key: 'actions', header: '', className: 'text-right', render: (s) => canManage ? (
        <Button variant="ghost" size="icon" aria-label={`Remove subscriber ${s.email}`} onClick={() => setConfirmDelete(s)}>
          <Trash2 className="h-4 w-4 text-rose-600" />
        </Button>
      ) : null,
    },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted-foreground">
          <strong>{active.length}</strong> active · <strong>{optedOut}</strong> opted out. This list never sends anything by itself — sending is the Communication hub&apos;s consent-gated campaigns.
        </p>
        {canManage && (
          <Button onClick={copyEmails} size="sm" disabled={active.length === 0}>
            <Users className="h-4 w-4 mr-1" /> Copy active emails
          </Button>
        )}
      </div>
      <DataTable
        columns={columns} rows={rows} loading={loading}
        empty={<div className="flex flex-col items-center justify-center gap-2 py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <Users className="h-9 w-9 text-muted-foreground/50" />
          <p className="font-medium">No subscribers yet</p>
          <p className="text-sm text-muted-foreground">The website&apos;s newsletter forms feed this list as visitors subscribe.</p>
        </div>}
      />
      <ConfirmDialog
        open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Remove subscriber?"
        description={confirmDelete ? `${confirmDelete.email} will be erased from the list entirely. (For a soft opt-out, use the unsubscribe link instead.)` : ''}
        confirmLabel="Remove" destructive
        onConfirm={() => confirmDelete ? remove(confirmDelete) : Promise.resolve()}
      />
    </div>
  );
}
