'use client';
// Repent Enterprise — admin module: WEBSITE & CONTENT (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The owner's content desk for the public marketing website — everything the
// site renders is written here:
//   Posts      — blog articles / announcements / guides, with a markdown
//                editor + live preview that matches the public renderer
//                byte-for-byte (shared SiteMarkdown component).
//   Pages      — custom pages (About us, Careers…) with nav placement.
//   FAQs, Testimonials — the landing page's curated blocks.
//   Inbox      — real leads from the public contact form (NEW → READ →
//                ARCHIVED, with reply links).
//   Subscribers— the newsletter list (copy-out; sending stays in the
//                consent-gated Communication hub by design).
//   Assets     — the public site's replaceable imagery: the home hero, the
//                social share card and every department card (Task 85).
//   Settings   — the announcement strip, hero headline/subtitle and opening
//                hours; every field falls back to the designed copy when
//                blank (the shop_home pattern).
// The author of a new post defaults to the SIGNED-IN staff member's real
// name (Task 82 rule: credit people, never bare roles).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { Badge2, ConfirmDialog, DataTable, Field, FormDialog, PageHeader, StatCard, type Column, formatDate } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { SiteMarkdown } from '@/components/site/site-markdown';
import {
  Eye, EyeOff, FileText, Globe2, HelpCircle, Image as ImageIcon, Inbox, Newspaper, Pencil, Pin, Plus, Settings2, Star, Trash2, Users,
} from 'lucide-react';
import { FaqsPanel, InboxPanel, SubscribersPanel, TestimonialsPanel } from './site-content-extras';
import { AssetsPanel } from './site-content-assets'; // Task 85 — the public site's image desk

// Type-only imports from the server service are erased at build — safe.
import type { PostRow, PageRow, SiteContentSettings } from '@/lib/site/content';

// ---------------------------------------------------------------------------
// Client-side DTO shapes (mirror the API responses)
// ---------------------------------------------------------------------------

type Post = PostRow;
type Page = PageRow;

const POST_TYPE_OPTIONS: { value: Post['type']; label: string; hint: string }[] = [
  { value: 'POST', label: 'Article', hint: 'A blog post — news, advice, story' },
  { value: 'ANNOUNCEMENT', label: 'Announcement', hint: 'A short dated notice' },
  { value: 'GUIDE', label: 'Guide', hint: 'A practical how-to' },
];

/** Same spelling as the server's slugify (src/lib/ecommerce/catalog.ts). */
function clientSlugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export default function SiteContentModule() {
  const { user } = useApp();
  const canManage = can(user, 'content.manage');
  const [posts, setPosts] = useState<Post[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [newMessages, setNewMessages] = useState(0);
  const [subscribers, setSubscribers] = useState(0);
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [p, pg, inbox, subs] = await Promise.all([
        apiGet<{ items: Post[] }>('/api/site/posts'),
        apiGet<{ items: Page[] }>('/api/site/pages'),
        apiGet<{ items: { status: string }[] }>('/api/site/inbox'),
        apiGet<{ items: unknown[] }>('/api/site/subscribers'),
      ]);
      setPosts(p.items ?? []);
      setPages(pg.items ?? []);
      setNewMessages((inbox.items ?? []).filter((m) => m.status === 'NEW').length);
      setSubscribers((subs.items ?? []).length);
    } catch {
      setPosts([]);
      setPages([]);
      setNewMessages(0);
      setSubscribers(0);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void loadOverview(); }, [loadOverview]);

  const published = posts.filter((p) => p.status === 'PUBLISHED').length;
  const scheduled = posts.filter((p) => p.status === 'SCHEDULED').length;
  const drafts = posts.filter((p) => p.status === 'DRAFT').length;

  return (
    <div>
      <PageHeader
        title="Website & Content"
        description={`The public website's content desk — posts, pages, FAQs, testimonials, the contact inbox and the presentation settings${user ? ` (writing as ${user.name})` : ''}.`}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Published posts" value={String(published)} sub={`${scheduled} scheduled · ${drafts} draft${drafts === 1 ? '' : 's'}`} icon={<Newspaper className="h-4 w-4" />} tone="green" />
        <StatCard title="Custom pages" value={String(pages.length)} sub={`${pages.filter((p) => p.showInNav).length} linked in the site nav`} icon={<FileText className="h-4 w-4" />} tone="navy" />
        <StatCard title="New messages" value={String(newMessages)} sub="from the website's contact form" icon={<Inbox className="h-4 w-4" />} tone={newMessages > 0 ? 'gold' : 'slate'} />
        <StatCard title="Newsletter subscribers" value={String(subscribers)} sub="grows as visitors subscribe" icon={<Users className="h-4 w-4" />} tone="sky" />
      </div>

      <Tabs defaultValue="posts" className="gap-4">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="posts" className="gap-1.5"><Newspaper className="h-3.5 w-3.5" /> Posts</TabsTrigger>
          <TabsTrigger value="pages" className="gap-1.5"><FileText className="h-3.5 w-3.5" /> Pages</TabsTrigger>
          <TabsTrigger value="faqs" className="gap-1.5"><HelpCircle className="h-3.5 w-3.5" /> FAQs</TabsTrigger>
          <TabsTrigger value="testimonials" className="gap-1.5"><Star className="h-3.5 w-3.5" /> Testimonials</TabsTrigger>
          <TabsTrigger value="inbox" className="gap-1.5">
            <Inbox className="h-3.5 w-3.5" /> Inbox
            {newMessages > 0 && <span className="ml-1 rounded-full bg-gold-500 px-1.5 text-[10px] font-bold text-navy-950">{newMessages}</span>}
          </TabsTrigger>
          <TabsTrigger value="subscribers" className="gap-1.5"><Users className="h-3.5 w-3.5" /> Subscribers</TabsTrigger>
          <TabsTrigger value="assets" className="gap-1.5"><ImageIcon className="h-3.5 w-3.5" /> Assets</TabsTrigger>
          <TabsTrigger value="settings" className="gap-1.5"><Settings2 className="h-3.5 w-3.5" /> Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="posts">
          <PostsPanel canManage={canManage} user={user} onChanged={loadOverview} />
        </TabsContent>
        <TabsContent value="pages">
          <PagesPanel canManage={canManage} onChanged={loadOverview} />
        </TabsContent>
        <TabsContent value="faqs">
          <FaqsPanel canManage={canManage} onChanged={loadOverview} />
        </TabsContent>
        <TabsContent value="testimonials">
          <TestimonialsPanel canManage={canManage} onChanged={loadOverview} />
        </TabsContent>
        <TabsContent value="inbox">
          <InboxPanel canManage={canManage} />
        </TabsContent>
        <TabsContent value="subscribers">
          <SubscribersPanel canManage={canManage} />
        </TabsContent>
        <TabsContent value="assets">
          <AssetsPanel canManage={canManage} />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsPanel canManage={canManage} />
        </TabsContent>
      </Tabs>
    </div>
  );
}


// ---------------------------------------------------------------------------
// Posts panel
// ---------------------------------------------------------------------------

function PostsPanel({ canManage, user, onChanged }: { canManage: boolean; user: { name: string } | null; onChanged: () => void }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Post | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Post | null>(null);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: Post[] }>('/api/site/posts');
      setRows(d.items ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) =>
      r.title.toLowerCase().includes(needle) ||
      r.slug.includes(needle) ||
      r.tags.includes(needle) ||
      (r.authorName || '').toLowerCase().includes(needle)
    );
  }, [rows, q]);

  const setPostStatus = async (post: Post, status: Post['status']) => {
    try {
      await apiPatch(`/api/site/posts/${post.id}`, { status });
      toast({
        title: status === 'PUBLISHED' ? 'Post published' : 'Post unpublished',
        description: `${post.title} is ${status === 'PUBLISHED' ? 'now live on the website' : 'hidden from the site (kept as a draft)'} — link: /site/blog/${post.slug}`,
      });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not change status', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const setFeatured = async (post: Post, featured: boolean) => {
    try {
      await apiPatch(`/api/site/posts/${post.id}`, { featured });
      toast({ title: featured ? 'Pinned to the top' : 'Unpinned', description: post.title });
      await load();
    } catch (err) {
      toast({ title: 'Could not change pin', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const remove = async (post: Post) => {
    try {
      await apiDelete(`/api/site/posts/${post.id}`);
      toast({ title: 'Post deleted', description: post.title });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not delete post', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setConfirmDelete(null);
    }
  };

  const columns: Column<Post>[] = [
    {
      key: 'title', header: 'Post', render: (p) => (
        <div className="min-w-0 max-w-[360px]">
          <p className="font-medium">
            {p.featured && <Pin className="mr-1 inline h-3.5 w-3.5 text-gold-600" aria-label="Pinned" />}
            {p.title}
          </p>
          <p className="text-xs text-muted-foreground">
            /site/blog/{p.slug}
            {p.authorName ? ` · by ${p.authorName}` : ''}
            {p.readMinutes > 0 ? ` · ${p.readMinutes} min` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'type', header: 'Type', className: 'hidden lg:table-cell', render: (p) => (
        <Badge2 tone={p.type === 'ANNOUNCEMENT' ? 'gold' : p.type === 'GUIDE' ? 'sky' : 'navy'}>
          {p.type === 'POST' ? 'article' : p.type === 'ANNOUNCEMENT' ? 'notice' : 'guide'}
        </Badge2>
      ),
    },
    { key: 'date', header: 'Date', className: 'hidden md:table-cell', render: (p) => <span className={`text-xs ${p.status === 'SCHEDULED' ? 'text-sky-600 dark:text-sky-400' : 'text-muted-foreground'}`}>{p.publishedAt ? (p.status === 'SCHEDULED' ? `goes live ${formatDate(p.publishedAt, false)}` : formatDate(p.publishedAt, false)) : '—'}</span> },
    {
      key: 'status', header: 'Status', render: (p) =>
        p.status === 'PUBLISHED' ? <Badge2 tone="green">live</Badge2>
        : p.status === 'SCHEDULED' ? <Badge2 tone="sky" title={p.publishedAt ? `Goes live automatically at ${formatDate(p.publishedAt, false)}` : 'Waiting for its go-live time'}>scheduled</Badge2>
        : <Badge2 tone="amber">draft</Badge2>,
    },
    {
      key: 'actions', header: '', className: 'text-right', render: (p) => canManage ? (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Edit post: ${p.title}`} onClick={() => setEditing(p)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost" size="icon"
            aria-label={p.featured ? `Unpin post: ${p.title}` : `Pin post: ${p.title}`}
            onClick={() => void setFeatured(p, !p.featured)}
          >
            <Pin className={`h-4 w-4 ${p.featured ? 'text-gold-600' : ''}`} />
          </Button>
          {p.status === 'PUBLISHED' ? (
            <Button variant="ghost" size="icon" aria-label={`Unpublish post: ${p.title}`} onClick={() => void setPostStatus(p, 'DRAFT')}>
              <Eye className="h-4 w-4 text-emerald-600" />
            </Button>
          ) : (
            <Button variant="ghost" size="icon" aria-label={p.status === 'SCHEDULED' ? `Publish post now: ${p.title}` : `Publish post: ${p.title}`} onClick={() => void setPostStatus(p, 'PUBLISHED')}>
              <Globe2 className="h-4 w-4" />
            </Button>
          )}
          {p.status === 'SCHEDULED' && (
            <Button variant="ghost" size="icon" aria-label={`Return scheduled post to draft: ${p.title}`} onClick={() => void setPostStatus(p, 'DRAFT')}>
              <EyeOff className="h-4 w-4" />
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={`Delete post: ${p.title}`} onClick={() => setConfirmDelete(p)}>
            <Trash2 className="h-4 w-4 text-rose-600" />
          </Button>
        </div>
      ) : null,
    },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter posts by title, slug, tag or author…"
          className="max-w-xs"
        />
        {canManage && (
          <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-1" /> New post</Button>
        )}
      </div>
      <DataTable
        columns={columns} rows={visible} loading={loading}
        empty={<div className="flex flex-col items-center justify-center gap-2 py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <Newspaper className="h-10 w-10 text-muted-foreground/50" />
          <p className="font-medium">No posts yet</p>
          <p className="text-sm text-muted-foreground">
            Write your first article, announcement or guide — it appears on the website the moment you publish it.
          </p>
        </div>}
      />
      <PostEditorDialog
        open={creating} onOpenChange={setCreating} defaultAuthor={user?.name ?? ''} onSaved={load} onChanged={onChanged}
      />
      <PostEditorDialog
        open={!!editing} existing={editing} onOpenChange={(o) => !o && setEditing(null)} defaultAuthor={user?.name ?? ''} onSaved={load} onChanged={onChanged}
      />
      <ConfirmDialog
        open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Delete post?"
        description={confirmDelete
          ? `"${confirmDelete.title}" will disappear from the website immediately. This cannot be undone.`
          : ''}
        confirmLabel="Delete post" destructive
        onConfirm={() => confirmDelete ? remove(confirmDelete) : Promise.resolve()}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// The post editor — markdown body + live preview
// ---------------------------------------------------------------------------

function PostEditorDialog({ existing, open, onOpenChange, defaultAuthor, onSaved, onChanged }: {
  existing?: Post | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** The signed-in staff member's real name — Task 82: credit the person. */
  defaultAuthor: string;
  onSaved: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [type, setType] = useState<Post['type']>('POST');
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [excerpt, setExcerpt] = useState('');
  const [body, setBody] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [tags, setTags] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [status, setStatus] = useState<Post['status']>('DRAFT');
  const [featured, setFeatured] = useState(false);
  const [publishDate, setPublishDate] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const scheduleFieldRef = useRef<HTMLDivElement>(null);

  // Task 84 — when the status switches to Scheduled, the go-live date field
  // becomes the one field that MUST be filled; bring it into view (the editor
  // is tall and the field otherwise sits below the fold).
  useEffect(() => {
    if (open && status === 'SCHEDULED') {
      scheduleFieldRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [open, status]);

  useEffect(() => {
    if (open) {
      setType(existing?.type ?? 'POST');
      setTitle(existing?.title ?? '');
      setSlug(existing?.slug ?? '');
      setSlugTouched(!!existing);
      setExcerpt(existing?.excerpt ?? '');
      setBody(existing?.body ?? '');
      setCoverImage(existing?.coverImage ?? '');
      setTags(existing?.tags ?? '');
      setAuthorName(existing?.authorName || defaultAuthor);
      setStatus(existing?.status ?? 'DRAFT');
      setFeatured(existing?.featured ?? false);
      const iso = existing?.publishedAt ?? undefined;
      setPublishDate(iso ? toLocalInput(iso) : '');
      setPreview(false);
    }
  }, [open, existing, defaultAuthor]);

  // Title → slug while the slug has not been edited by hand.
  useEffect(() => {
    if (!slugTouched) setSlug(clientSlugify(title));
  }, [title, slugTouched]);

  const words = body.split(/\s+/).filter(Boolean).length;
  const readMinutes = words === 0 ? 0 : Math.max(1, Math.round(words / 200));

  const submit = async () => {
    if (busy) return;
    if (title.trim().length === 0) {
      toast({ title: 'A title is required', variant: 'destructive' });
      return;
    }
    if (body.trim().length === 0) {
      toast({ title: 'The post needs a body', description: 'Write the article in the body field — markdown is supported.', variant: 'destructive' });
      return;
    }
    // Task 84 — a scheduled post must carry its future go-live moment.
    if (status === 'SCHEDULED' && !publishDate) {
      toast({ title: 'Pick the go-live time', description: 'A scheduled post needs the date and time it should appear on the website.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        type, title, slug: slug || clientSlugify(title), excerpt, body,
        coverImage: coverImage.trim() || null,
        tags, authorName, status, featured,
      };
      if (publishDate) payload.publishedAt = new Date(publishDate).toISOString();
      const liveAt = publishDate ? formatDate(new Date(publishDate).toISOString(), false) : '';
      if (existing) {
        await apiPatch(`/api/site/posts/${existing.id}`, payload);
        toast({
          title: status === 'SCHEDULED' ? 'Post scheduled' : 'Post saved',
          description: status === 'PUBLISHED' ? `Live at /site/blog/${slug || existing.slug}` : status === 'SCHEDULED' ? `The website publishes it automatically at ${liveAt} — /site/blog/${slug || existing.slug}` : 'Saved as a draft',
        });
      } else {
        const saved = await apiPost<Post>('/api/site/posts', payload);
        toast({
          title: status === 'PUBLISHED' ? 'Post published' : status === 'SCHEDULED' ? 'Post scheduled' : 'Draft created',
          description: status === 'PUBLISHED' ? `Live at /site/blog/${saved.slug}` : status === 'SCHEDULED' ? `The website publishes it automatically at ${liveAt} — no one needs to be signed in. /site/blog/${saved.slug}` : 'Publish or schedule it when you are ready',
        });
      }
      onOpenChange(false);
      onSaved();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save post', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title={existing ? `Edit: ${existing.title}` : 'New post'}
      description="Write in markdown — the preview shows exactly what the website will render."
      size="full"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span>{words.toLocaleString()} words · ~{readMinutes || 1} min read</span>
            <div className="flex items-center gap-2">
              <Switch checked={preview} onCheckedChange={setPreview} id="preview-toggle" />
              <Label htmlFor="preview-toggle" className="text-xs">Live preview</Label>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? 'Saving…' : existing ? 'Save changes' : status === 'PUBLISHED' ? 'Publish post' : status === 'SCHEDULED' ? 'Schedule post' : 'Save draft'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        {/* ---------- Left: the editor fields ---------- */}
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Type" hint="Article — a blog post · Announcement — a dated notice · Guide — a practical how-to">
              <Select value={type} onValueChange={(v) => setType(v as Post['type'])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {POST_TYPE_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Status">
              <Select value={status} onValueChange={(v) => setStatus(v as Post['status'])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DRAFT">Draft</SelectItem>
                  <SelectItem value="SCHEDULED">Scheduled</SelectItem>
                  <SelectItem value="PUBLISHED">Published</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="Title" required>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="e.g. Choosing the right diaper size for your baby" />
          </Field>
          <Field label="Web address (slug)" hint="The link the post lives at — auto-fills from the title until you edit it.">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap">/site/blog/</span>
              <Input value={slug} onChange={(e) => { setSlugTouched(true); setSlug(clientSlugify(e.target.value)); }} maxLength={120} placeholder="auto-from-title" />
            </div>
          </Field>
          <Field label="Summary (excerpt)" hint="The card text and Google description — one or two sentences.">
            <Textarea value={excerpt} onChange={(e) => setExcerpt(e.target.value)} rows={2} maxLength={400} />
          </Field>
          <Field label="Body" required hint="Markdown: headings (#, ##), **bold**, lists, > quotes, tables, [links](url).">
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={14}
              maxLength={50000}
              className="font-mono text-[13px] leading-relaxed"
              placeholder={'## A heading\n\nWrite your article…\n\n- point one\n- point two'}
            />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Tags" hint="Comma-separated; become filter chips.">
              <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="baby-care, diapers, ghana" maxLength={200} />
            </Field>
            <Field label="Author" hint="Credited under the title — a real person's name.">
              <Input value={authorName} onChange={(e) => setAuthorName(e.target.value)} maxLength={80} />
            </Field>
          </div>
          <Field label="Cover image URL" hint="Optional. A photo makes the cards richer; blank shows the typographic brand card.">
            <Input value={coverImage} onChange={(e) => setCoverImage(e.target.value)} maxLength={500} placeholder="/site/og-cover.png or https://…" />
          </Field>
          {coverImage.trim() && (
            <div className="overflow-hidden rounded-xl border">
                      <img src={coverImage.trim()} alt="Cover preview" className="max-h-40 w-full object-cover" />
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div ref={scheduleFieldRef}>
              <Field
                label={status === 'SCHEDULED' ? 'Goes live at' : 'Publish date (optional)'}
                required={status === 'SCHEDULED'}
                hint={status === 'SCHEDULED'
                  ? 'The post appears on the website by itself at this time — no one needs to be signed in.'
                  : 'Leave empty to use today when publishing. To go live later automatically, set a future date and choose Scheduled.'}
              >
                <Input type="datetime-local" value={publishDate} onChange={(e) => setPublishDate(e.target.value)} />
              </Field>
            </div>
            <div className="flex items-end gap-3 pb-1">
              <div className="flex items-center gap-2">
                <Switch checked={featured} onCheckedChange={setFeatured} id="featured-toggle" />
                <Label htmlFor="featured-toggle" className="text-sm font-normal">Pin to the top of the blog</Label>
              </div>
            </div>
          </div>
        </div>

        {/* ---------- Right: the live preview (same renderer as the site) ---------- */}
        <div className={`space-y-3 ${preview ? '' : 'hidden lg:block'}`}>
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Live preview — exactly what the website renders</p>
          <div className="max-h-[640px] overflow-y-auto rounded-xl border bg-background p-5" style={{ scrollbarWidth: 'thin' }}>
            <article>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gold-600">
                {POST_TYPE_OPTIONS.find((o) => o.value === type)?.label}
              </p>
              <h1 className="mt-1 font-serif text-2xl font-extrabold leading-tight tracking-tight text-foreground">{title || 'Your title will appear here'}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {authorName && <span className="font-semibold text-foreground">{authorName}</span>}
                {publishDate && <span>{formatDate(new Date(publishDate).toISOString(), false)}</span>}
                {readMinutes > 0 && <span>· {readMinutes} min read</span>}
              </div>
              {excerpt && (
                <p className="mt-4 border-l-4 border-gold-500 pl-3 font-serif text-[15px] leading-relaxed text-muted-foreground">{excerpt}</p>
              )}
              <div className="mt-4">
                <SiteMarkdown variant="admin">{body || 'Start writing on the left — headings, lists, quotes and tables all render live here.'}</SiteMarkdown>
              </div>
            </article>
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

/** ISO → datetime-local input value (the field's own format). */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Pages panel
// ---------------------------------------------------------------------------

function PagesPanel({ canManage, onChanged }: { canManage: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Page[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Page | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Page | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: Page[] }>('/api/site/pages');
      setRows(d.items ?? []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const remove = async (page: Page) => {
    try {
      await apiDelete(`/api/site/pages/${page.id}`);
      toast({ title: 'Page deleted', description: page.title });
      await load();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not delete page', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setConfirmDelete(null);
    }
  };

  const columns: Column<Page>[] = [
    {
      key: 'title', header: 'Page', render: (p) => (
        <div className="min-w-0 max-w-[360px]">
          <p className="font-medium">{p.title}</p>
          <p className="text-xs text-muted-foreground">/site/pages/{p.slug}</p>
        </div>
      ),
    },
    {
      key: 'nav', header: 'In navigation?', className: 'hidden sm:table-cell', render: (p) =>
        p.showInNav ? <Badge2 tone="gold" title={`Shown as “${p.navLabel || p.title}”`}>{p.navLabel || 'linked'}</Badge2> : <Badge2 tone="slate">not linked</Badge2>,
    },
    { key: 'order', header: 'Order', className: 'hidden md:table-cell', render: (p) => <span className="text-sm tabular-nums">{p.sortOrder}</span> },
    {
      key: 'status', header: 'Status', render: (p) =>
        p.status === 'PUBLISHED' ? <Badge2 tone="green">live</Badge2> : <Badge2 tone="amber">draft</Badge2>,
    },
    {
      key: 'actions', header: '', className: 'text-right', render: (p) => canManage ? (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Edit page: ${p.title}`} onClick={() => setEditing(p)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Delete page: ${p.title}`} onClick={() => setConfirmDelete(p)}>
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
          Custom website pages — About us, Careers, Delivery policy… Pages can appear in the website&apos;s menu.
        </p>
        {canManage && (
          <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-1" /> New page</Button>
        )}
      </div>
      <DataTable
        columns={columns} rows={rows} loading={loading}
        empty={<div className="flex flex-col items-center justify-center gap-2 py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <FileText className="h-10 w-10 text-muted-foreground/50" />
          <p className="font-medium">No custom pages yet</p>
          <p className="text-sm text-muted-foreground">Create pages like &ldquo;About us&rdquo; — they appear in the website navigation once you link them.</p>
        </div>}
      />
      <PageEditorDialog open={creating} onOpenChange={setCreating} onSaved={load} onChanged={onChanged} />
      <PageEditorDialog open={!!editing} existing={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={load} onChanged={onChanged} />
      <ConfirmDialog
        open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Delete page?"
        description={confirmDelete ? `"${confirmDelete.title}" (${confirmDelete.slug}) will disappear from the website immediately.` : ''}
        confirmLabel="Delete page" destructive
        onConfirm={() => confirmDelete ? remove(confirmDelete) : Promise.resolve()}
      />
    </div>
  );
}

function PageEditorDialog({ existing, open, onOpenChange, onSaved, onChanged }: {
  existing?: Page | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [body, setBody] = useState('');
  const [navLabel, setNavLabel] = useState('');
  const [showInNav, setShowInNav] = useState(false);
  const [sortOrder, setSortOrder] = useState(0);
  const [status, setStatus] = useState<Page['status']>('DRAFT');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle(existing?.title ?? '');
      setSlug(existing?.slug ?? '');
      setSlugTouched(!!existing);
      setBody(existing?.body ?? '');
      setNavLabel(existing?.navLabel ?? '');
      setShowInNav(existing?.showInNav ?? false);
      setSortOrder(existing?.sortOrder ?? 0);
      setStatus(existing?.status ?? 'DRAFT');
      setPreview(false);
    }
  }, [open, existing]);

  useEffect(() => {
    if (!slugTouched) setSlug(clientSlugify(title));
  }, [title, slugTouched]);

  const submit = async () => {
    if (busy) return;
    if (title.trim().length === 0) {
      toast({ title: 'A title is required', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const payload = {
        title, slug: slug || clientSlugify(title), body,
        navLabel, showInNav, sortOrder, status,
      };
      if (existing) {
        await apiPatch(`/api/site/pages/${existing.id}`, payload);
        toast({ title: 'Page saved', description: status === 'PUBLISHED' ? `Live at /site/pages/${slug || existing.slug}` : 'Saved as a draft' });
      } else {
        const saved = await apiPost<Page>('/api/site/pages', payload);
        toast({ title: status === 'PUBLISHED' ? 'Page published' : 'Draft page created', description: `/site/pages/${saved.slug}` });
      }
      onOpenChange(false);
      onSaved();
      onChanged();
    } catch (err) {
      toast({ title: 'Could not save page', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      title={existing ? `Edit: ${existing.title}` : 'New page'}
      description="Custom pages live in the website menu when you link them — the body is markdown."
      size="full"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Switch checked={preview} onCheckedChange={setPreview} id="page-preview-toggle" />
            <Label htmlFor="page-preview-toggle" className="text-xs">Live preview</Label>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : existing ? 'Save changes' : status === 'PUBLISHED' ? 'Publish page' : 'Save draft'}</Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Title" required>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="e.g. About us" />
            </Field>
            <Field label="Status">
              <Select value={status} onValueChange={(v) => setStatus(v as Page['status'])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DRAFT">Draft</SelectItem>
                  <SelectItem value="PUBLISHED">Published</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="Web address (slug)" hint="Auto-fills from the title. Reserved words (blog, shop…) are refused.">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap">/site/pages/</span>
              <Input value={slug} onChange={(e) => { setSlugTouched(true); setSlug(clientSlugify(e.target.value)); }} maxLength={120} />
            </div>
          </Field>
          <Field label="Body" required hint="Markdown, exactly like posts — the preview matches the website.">
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={12}
              maxLength={50000}
              className="font-mono text-[13px] leading-relaxed"
              placeholder={'## Our story\n\nTell the website\u2019s visitors who you are…'}
            />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Menu label" hint="Shown in the site navigation when linked.">
              <Input value={navLabel} onChange={(e) => setNavLabel(e.target.value)} maxLength={40} placeholder="e.g. About us" />
            </Field>
            <Field label="Menu order">
              <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value) || 0)} />
            </Field>
          </div>
          <div className="flex items-center gap-3">
            <Switch checked={showInNav} onCheckedChange={setShowInNav} id="page-nav-toggle" />
            <Label htmlFor="page-nav-toggle" className="text-sm font-normal">Show this page in the website navigation</Label>
          </div>
        </div>
        <div className={`space-y-3 ${preview ? '' : 'hidden lg:block'}`}>
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Live preview — exactly what the website renders</p>
          <div className="max-h-[560px] overflow-y-auto rounded-xl border bg-background p-5" style={{ scrollbarWidth: 'thin' }}>
            <h1 className="font-serif text-2xl font-extrabold tracking-tight text-foreground">{title || 'Your page title'}</h1>
            <SiteMarkdown variant="admin">{body || 'Start writing on the left — the page renders live here.'}</SiteMarkdown>
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Settings panel (presentation overrides)
// ---------------------------------------------------------------------------

function SettingsPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const [heroTitle, setHeroTitle] = useState('');
  const [heroSubtitle, setHeroSubtitle] = useState('');
  const [openingHours, setOpeningHours] = useState('');
  const [busy, setBusy] = useState(false);
  const [original, setOriginal] = useState<SiteContentSettings | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = await apiGet<SiteContentSettings>('/api/site/settings');
      setAnnouncement(s.announcement ?? '');
      setHeroTitle(s.heroTitle ?? '');
      setHeroSubtitle(s.heroSubtitle ?? '');
      setOpeningHours(s.openingHours ?? '');
      setOriginal(s);
    } catch {
      setOriginal(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await apiPut<SiteContentSettings>('/api/site/settings', {
        announcement: announcement.trim() || null,
        heroTitle: heroTitle.trim() || null,
        heroSubtitle: heroSubtitle.trim() || null,
        openingHours: openingHours.trim() || null,
      });
      setOriginal(saved);
      toast({ title: 'Website settings saved', description: 'The public site picks them up on its next visit (pages are not cached).' });
    } catch (err) {
      toast({ title: 'Could not save settings', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const dirty =
    !!original &&
    (announcement.trim() !== (original.announcement ?? '') ||
      heroTitle.trim() !== (original.heroTitle ?? '') ||
      heroSubtitle.trim() !== (original.heroSubtitle ?? '') ||
      openingHours.trim() !== (original.openingHours ?? ''));

  if (loading) {
    return <p className="py-8 text-sm text-muted-foreground">Loading the website settings…</p>;
  }

  return (
    <div className="max-w-2xl space-y-5">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        Every field is optional — leave one <strong>blank</strong> and the website keeps its designed default copy for it.
      </div>
      <Field label="Announcement strip" hint="The gold bar across the very top of every page.">
        <Input value={announcement} onChange={(e) => setAnnouncement(e.target.value)} maxLength={160} />
      </Field>
      <Field label="Hero headline" hint="The big heading on the home page. Blank = the designed gradient headline.">
        <Input value={heroTitle} onChange={(e) => setHeroTitle(e.target.value)} maxLength={120} />
      </Field>
      <Field label="Hero paragraph" hint="The text under the headline. Blank = the designed copy.">
        <Textarea value={heroSubtitle} onChange={(e) => setHeroSubtitle(e.target.value)} rows={3} maxLength={400} />
      </Field>
      <Field label="Opening hours" hint="The contact section's hours card.">
        <Textarea value={openingHours} onChange={(e) => setOpeningHours(e.target.value)} rows={2} maxLength={300} />
      </Field>
      {canManage && (
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save website settings'}</Button>
          {dirty && <span className="text-xs font-medium text-amber-600">Unsaved changes</span>}
        </div>
      )}
    </div>
  );
}
