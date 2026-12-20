'use client';
// Repent Enterprise — login screen + first-run setup wizard.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { apiGet, apiPost, errorMessage } from '@/lib/api-client';
import { useApp } from './store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ShieldCheck, Loader2, AlertTriangle } from 'lucide-react';

type SyncBanner = { kind: 'bootstrap' } | { kind: 'error'; message: string | null };

export function LoginScreen() {
  const { needsSetup, refreshSession } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<SyncBanner | null>(null);

  // One-time probe (public endpoint): on a branch laptop still downloading its
  // first snapshot — or whose replication hit an error — explain the state
  // before the user tries to sign in. No polling; the page reloads on retry.
  useEffect(() => {
    let cancelled = false;
    apiGet<{ mode: string; configured: boolean; bootstrapped: boolean; status: string; lastError: string | null }>('/api/sync/status')
      .then((d) => {
        if (cancelled) return;
        if (d.mode === 'local' && d.configured && !d.bootstrapped) setSyncBanner({ kind: 'bootstrap' });
        else if (d.mode === 'local' && d.status === 'ERROR') setSyncBanner({ kind: 'error', message: d.lastError });
      })
      .catch(() => { /* cloud hub or unreachable — no banner */ });
    return () => { cancelled = true; };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/auth/login', { email, password });
      await refreshSession();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-navy-950 flex flex-col items-center justify-center p-4">
      {/* ── Hero background layers (pure CSS + brand assets, hydration-safe) ── */}
      {/* Base: deep navy gradient */}
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-navy-950 via-navy-900 to-navy-800" />
      {/* Gold aurora glow from the top */}
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(75%_55%_at_50%_0%,rgba(217,174,51,0.15),transparent_70%)]" />
      {/* Fine dot texture for depth */}
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(rgba(185,204,232,0.06)_1px,transparent_1px)] [background-size:24px_24px]" />

      {/* Giant ghost emblem watermark — bottom right, cropped, gently drifting */}
      <div aria-hidden className="pointer-events-none absolute -bottom-16 -right-28 select-none motion-safe:animate-[float-slow_26s_ease-in-out_infinite_alternate]">
        <Image src="/brand/emblem-watermark-gold.png" alt="" width={568} height={330} className="h-auto w-[26rem] -rotate-12 opacity-[0.26] sm:w-[33rem] lg:w-[38rem]" />
      </div>
      {/* Secondary ghost — top left, balancing the composition */}
      <div aria-hidden className="pointer-events-none absolute -left-20 -top-14 select-none">
        <Image src="/brand/emblem-watermark-gold.png" alt="" width={568} height={330} className="h-auto w-64 rotate-12 opacity-[0.13] sm:w-72" />
      </div>
      {/* Vignette — keeps the centre readable and adds cinematic depth */}
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(2,6,23,0.42)_100%)]" />

      <div className="relative z-10 w-full max-w-sm">
        <div className="flex flex-col items-center mb-5">
          {/* Official logo — emblem mark in a rounded white badge, echoing the loading-screen tile */}
          <div className="relative animate-in fade-in zoom-in-95 duration-500">
            {/* soft gold halo behind the badge */}
            <div aria-hidden className="absolute -inset-3 rounded-full bg-gold-400/25 blur-lg" />
            <div className="relative flex h-36 w-36 items-center justify-center rounded-full bg-white ring-4 ring-gold-400/90 shadow-2xl shadow-navy-950/60">
              <Image src="/brand/logo-emblem-640.png" alt="" width={568} height={330} priority className="w-28 h-auto" />
            </div>
          </div>
          <div className="animate-in fade-in slide-in-from-bottom-2 duration-500">
            <h1 className="mt-5 text-center text-[1.65rem] font-bold leading-tight tracking-tight text-white">Repent Enterprise</h1>
            <p className="mt-1.5 text-center text-[10.5px] font-semibold uppercase tracking-[0.15em] text-gold-300">Provision · Books · Baby Care · Postnatal</p>
            <p className="mt-2 text-center text-sm text-navy-200">POS &amp; Retail Management System</p>
          </div>
        </div>
        {syncBanner?.kind === 'bootstrap' && (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2" role="status">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>This till is downloading the latest data from headquarters. Sign-in will work once the initial sync completes — usually a few minutes.</span>
          </div>
        )}
        {syncBanner?.kind === 'error' && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 flex gap-2" role="alert">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span className="break-words">Local sync problem: {syncBanner.message ?? 'unknown error'}. The till still works offline; ask your administrator to check.</span>
          </div>
        )}
        <Card className="border-navy-700/60 shadow-xl shadow-navy-950/40">
          <CardHeader>
            <CardTitle className="text-lg">{needsSetup ? 'First-run Setup' : 'Sign in'}</CardTitle>
            <CardDescription>
              {needsSetup ? 'Create the administrator account to begin.' : 'Enter your staff credentials to continue.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {needsSetup ? <SetupWizard /> : (
              <form onSubmit={submit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@repententerprise.com" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
                </div>
                {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Sign in
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
        <p className="text-center text-xs text-navy-200/80 mt-6">
          Developed and Powered by <span className="font-medium text-gold-400">KINGSTECH PLC</span>
        </p>
      </div>
    </div>
  );
}

function SetupWizard() {
  const { refreshSession } = useApp();
  const [form, setForm] = useState({
    orgName: 'Repent Enterprise', adminName: '', adminEmail: '', adminPassword: '',
    branchName: 'Main Branch', currency: 'GHS', taxInclusive: true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/setup/wizard', form);
      await refreshSession();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3.5">
      <div className="space-y-1.5">
        <Label htmlFor="su-org">Business name</Label>
        <Input id="su-org" required value={form.orgName} onChange={(e) => set('orgName', e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="su-branch">First branch</Label>
          <Input id="su-branch" required value={form.branchName} onChange={(e) => set('branchName', e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="su-cur">Currency</Label>
          <Input id="su-cur" required value={form.currency} onChange={(e) => set('currency', e.target.value)} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="su-name">Administrator name</Label>
        <Input id="su-name" required value={form.adminName} onChange={(e) => set('adminName', e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="su-email">Administrator email</Label>
        <Input id="su-email" type="email" required value={form.adminEmail} onChange={(e) => set('adminEmail', e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="su-pw">Password (min 8 characters)</Label>
        <Input id="su-pw" type="password" required minLength={8} value={form.adminPassword} onChange={(e) => set('adminPassword', e.target.value)} />
      </div>
      {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
        Complete setup
      </Button>
      <p className="text-xs text-muted-foreground">
        Setup is locked after completion — only the administrator can add staff accounts.
      </p>
    </form>
  );
}
