'use client';
// Repent Enterprise — Website & Content: the ASSETS panel (Task 85).
// Developed and Powered by KINGTECH PLC.
//
// The owner's image desk for the public marketing site. Every slot is a
// designed default the owner may REPLACE with a real photograph:
//   - the home hero and the social share card (fixed slots), and
//   - one card per PUBLISHED shop category (so the department grid on the
//     landing page always matches what the shop actually sells).
// Uploads run through the SAME provider pipeline as product photos
// (Settings → Image Storage: built-in database, Vercel Blob or Cloudinary),
// so an unconfigured provider fails honestly here with the exact missing
// environment variables — never a fake URL. Alt text is written alongside
// the image (the designed default carries its own alt until replaced).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPut, apiUpload, errorMessage } from '@/lib/api-client';
import { Badge2, Field } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { Image as ImageIcon, Info, RotateCcw, Upload } from 'lucide-react';
import {
  CATEGORY_KEY_PREFIX,
  SITE_IMAGE_SLOTS,
  defaultImageForCategory,
  type SiteImagerySlot,
} from '@/lib/site/imagery';

// Client-side DTO shapes (mirror the API response; never import the server service).
type AssetRow = { key: string; url: string; alt: string; updatedBy: string | null; updatedAt: string };
type AssetsPayload = {
  items: AssetRow[];
  categories: { id: string; name: string; slug: string | null }[];
  slots: SiteImagerySlot[];
  limits: { maxBytes: number; allowedMimes: string[]; altMax: number };
};

export function AssetsPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [payload, setPayload] = useState<AssetsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<AssetsPayload>('/api/site/assets');
      setPayload(d);
    } catch {
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (loading) {
    return <p className="py-8 text-sm text-muted-foreground">Loading the website imagery…</p>;
  }

  if (!payload) {
    return (
      <p className="py-8 text-sm text-muted-foreground">
        The image desk could not be reached. Refresh the page and try again.
      </p>
    );
  }

  const byKey = new Map(payload.items.map((r) => [r.key, r]));
  const maxMb = Math.round(payload.limits.maxBytes / (1024 * 1024));

  return (
    <div className="space-y-8">
      <div className="flex items-start gap-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          Every picture on the public website has a <strong>designed default</strong> — replace it here with your
          own photograph (JPG, PNG, WebP or GIF, at most {maxMb} MB). Uploads go through the shop&apos;s configured
          image storage (<em>Settings → Image Storage</em>). Blanking the alt text falls back to the default
          wording; <strong>Reset</strong> brings the designed image back.
        </p>
      </div>

      {/* Fixed slots — the hero + the social share card */}
      <section aria-labelledby="assets-fixed-heading" className="space-y-4">
        <h3 id="assets-fixed-heading" className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
          Site imagery
        </h3>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {(payload.slots ?? SITE_IMAGE_SLOTS).map((slot) => (
            <AssetSlotCard
              key={slot.key}
              slotKey={slot.key}
              label={slot.label}
              hint={slot.hint}
              aspect={slot.aspect}
              defaultSrc={slot.defaultSrc}
              defaultAlt={slot.defaultAlt}
              override={byKey.get(slot.key)}
              altMax={payload.limits.altMax}
              maxMb={maxMb}
              canManage={canManage}
              onChanged={load}
            />
          ))}
        </div>
      </section>

      {/* Department cards — one slot per published shop category */}
      <section aria-labelledby="assets-categories-heading" className="space-y-4">
        <h3 id="assets-categories-heading" className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
          Department cards
        </h3>
        {payload.categories.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            No categories are published to the online shop yet — the website is showing its designed department
            cards. Publish categories from <strong>Online Shop → Catalogue</strong> and their slots appear here.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {payload.categories.map((c, i) => (
              <AssetSlotCard
                key={c.id}
                slotKey={`${CATEGORY_KEY_PREFIX}${c.id}`}
                label={c.name}
                hint="The department card on the landing page. Landscape images around 4:3 look best."
                aspect="aspect-[4/3]"
                defaultSrc={defaultImageForCategory(c.name, i)}
                defaultAlt={`${c.name} at Repent Enterprise`}
                override={byKey.get(`${CATEGORY_KEY_PREFIX}${c.id}`)}
                altMax={payload.limits.altMax}
                maxMb={maxMb}
                canManage={canManage}
                onChanged={load}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function AssetSlotCard({
  slotKey, label, hint, aspect, defaultSrc, defaultAlt, override, altMax, maxMb, canManage, onChanged,
}: {
  slotKey: string;
  label: string;
  hint: string;
  aspect: string;
  defaultSrc: string;
  defaultAlt: string;
  override?: AssetRow;
  altMax: number;
  maxMb: number;
  canManage: boolean;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [alt, setAlt] = useState(override?.alt ?? '');
  const [altDirty, setAltDirty] = useState(false);

  useEffect(() => { setAlt(override?.alt ?? ''); setAltDirty(false); }, [override?.alt]);

  const src = override?.url ?? defaultSrc;
  const altText = override ? (override.alt.trim() ? override.alt : defaultAlt) : defaultAlt;

  const upload = async (file: File) => {
    if (busy) return;
    if (file.size > maxMb * 1024 * 1024) {
      toast({ title: 'Image too large', description: `Images must be at most ${maxMb} MB. Compress it and try again.`, variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('key', slotKey);
      fd.append('file', file);
      fd.append('alt', alt);
      const d = await apiUpload<{ provider: string }>('/api/site/assets', fd);
      toast({
        title: 'Image updated',
        description: `The public site picks it up on its next visit. Stored via ${d.provider === 'DATABASE' ? 'the database (built-in)' : d.provider === 'VERCEL_BLOB' ? 'Vercel Blob' : 'Cloudinary'}.`,
      });
      onChanged();
    } catch (e) {
      toast({ title: 'Upload failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const saveAlt = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiPut('/api/site/assets', { key: slotKey, alt });
      setAltDirty(false);
      toast({ title: 'Alt text saved', description: 'Screen readers and search engines will read the new wording.' });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not save alt text', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiDelete(`/api/site/assets?key=${encodeURIComponent(slotKey)}`);
      toast({ title: 'Reset to the designed default', description: 'The website shows its own imagery for this slot again.' });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not reset', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className={`relative ${aspect} bg-navy-50 dark:bg-navy-800`}>
        {/* Plain <img>: uploaded overrides may live on an external CDN URL the
            image optimizer has no remotePatterns entry for. */}
        <img src={src} alt={altText} className="absolute inset-0 h-full w-full object-cover" />
        {override && (
          <span className="absolute right-2 top-2">
            <Badge2 tone="gold">Your image</Badge2>
          </span>
        )}
      </div>
      <div className="space-y-3 p-4">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
            <ImageIcon className="h-4 w-4 text-gold-600" aria-hidden /> {label}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{hint}</p>
        </div>

        {canManage && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }}
              />
              <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
                <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden /> {override ? 'Replace image' : 'Upload image'}
              </Button>
              {override && (
                <Button size="sm" variant="outline" onClick={() => void reset()} disabled={busy}>
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Reset
                </Button>
              )}
            </div>
            {override ? (
              <Field label="Alt text" hint="Describes the picture for screen readers and search engines. Blank = the designed wording.">
                <div className="flex items-center gap-2">
                  <Input
                    value={alt}
                    onChange={(e) => { setAlt(e.target.value); setAltDirty(true); }}
                    maxLength={altMax}
                    placeholder={defaultAlt}
                  />
                  <Button size="sm" variant="outline" onClick={() => void saveAlt()} disabled={busy || !altDirty}>
                    Save
                  </Button>
                </div>
              </Field>
            ) : (
              <p className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                <strong>Designed default alt text:</strong> {defaultAlt}
              </p>
            )}
          </>
        )}
      </div>
    </article>
  );
}
