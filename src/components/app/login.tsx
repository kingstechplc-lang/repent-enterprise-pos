'use client';
// Repent Enterprise — login screen + first-run setup wizard.
// Task 65: sign-in accepts an email address OR a username, the password
// field carries a visibility toggle, and when the server is unreachable the
// screen falls back to this device's offline tickets so till staff can sign
// in and keep selling (cash sales queue exactly as they already do).
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { apiGet, apiPost, errorMessage, ApiClientError } from '@/lib/api-client';
import { useApp } from './store';
import { PasswordInput } from './password-input';
import { saveOfflineTicket, verifyOfflineCredentials, saveOfflineSession, stashReauth } from '@/lib/offline-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ShieldCheck, Loader2, AlertTriangle, WifiOff } from 'lucide-react';

type SyncBanner = { kind: 'bootstrap' } | { kind: 'error'; message: string | null };

type LoginResponse = {
  id: string; name: string; email: string; username: string | null; mustChangePassword: boolean;
};

export function LoginScreen() {
  const { needsSetup, refreshSession, adoptOfflineSession } = useApp();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [allowOffline, setAllowOffline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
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

  /** Store this device's offline ticket for the signed-in staff member — the
   *  snapshot comes from the fresh session the sign-in just established.
   *  Flagged (starter-password) accounts get a FLAGGED ticket: it honestly
   *  refuses offline sign-in until the change-password gate refreshes it. */
  async function rememberForOffline(ident: string, pw: string) {
    const snap = useApp.getState();
    if (!snap.user || !snap.org) return;
    await saveOfflineTicket({
      identifier: ident,
      password: pw,
      user: snap.user,
      org: snap.org,
      branches: snap.branches,
      storefronts: snap.storefronts,
    }).catch(() => { /* storage blocked — offline sign-in just won't be remembered */ });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setOfflineNote(null);

    // Task 66 — when the browser already knows it is offline, do NOT wait on
    // a doomed server request (on some network stacks a dead POST hangs for
    // tens of seconds before failing, which reads as "offline sign-in broken").
    // Verify against this device's tickets immediately instead.
    const definitelyOffline = typeof navigator !== 'undefined' && !navigator.onLine;

    try {
      if (definitelyOffline) throw new TypeError('offline');
      await apiPost<LoginResponse>('/api/auth/login', { identifier, password });
      await refreshSession();
      if (allowOffline) await rememberForOffline(identifier, password);
    } catch (err) {
      if (!definitelyOffline && err instanceof ApiClientError) {
        // The server answered — its verdict is final.
        setError(errorMessage(err));
      } else {
        // Network failure — no server at all. Offline sign-in: verify against
        // this device's tickets and open an offline session. (Task 66: this
        // path is also fully guarded — exotic browsers without WebCrypto or
        // with blocked storage get an honest message, never a crash.)
        try {
          const result = await verifyOfflineCredentials(identifier, password);
          if (result.ok) {
            saveOfflineSession(result.session);
            stashReauth(identifier, password);
            adoptOfflineSession(result.session);
            setOfflineNote(`Signed in offline as ${result.session.user.name} — cash sales queue and sync when the internet returns.`);
          } else {
            setError(
              result.reason === 'EXPIRED'
                ? 'No internet connection — the offline sign-in saved on this device has expired (7 days). Reconnect once to refresh it.'
                : result.reason === 'MUST_CHANGE_PASSWORD'
                  ? 'No internet connection — this account must set its own password before it can be used. Please reconnect once.'
                  : 'No internet connection and this device has no matching saved sign-in for that email/username. Sign in once while online to enable offline sign-in here.',
            );
          }
        } catch {
          setError('No internet connection, and this browser cannot verify offline sign-ins (storage or security features unavailable). Use the POS online, or try a supported browser.');
        }
      }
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
                  <Label htmlFor="identifier">Email or username</Label>
                  <Input
                    id="identifier"
                    type="text"
                    inputMode="email"
                    autoCapitalize="none"
                    autoComplete="username"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="e.g. manager@repententerprise.com or abena"
                    aria-label="Email or username"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <PasswordInput
                    id="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </div>
                {/* Offline sign-in opt-in (Task 65) */}
                <label
                  htmlFor="allow-offline"
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-navy-700/50 bg-navy-800/40 px-3 py-2.5"
                >
                  <Checkbox
                    id="allow-offline"
                    checked={allowOffline}
                    onCheckedChange={(v) => setAllowOffline(v === true)}
                    className="mt-0.5"
                    aria-label="Allow offline sign-in on this device"
                  />
                  <span className="text-xs leading-relaxed text-navy-200">
                    <span className="font-medium text-white">Allow offline sign-in on this device</span>
                    <br />
                    Saves a secure password verifier here so you can still sign in and sell (cash only) when the internet is down. Manage it in Offline &amp; Sync.
                  </span>
                </label>
                {error && <p className="text-sm text-rose-400" role="alert">{error}</p>}
                {offlineNote && (
                  <p className="flex items-start gap-2 rounded-lg border border-amber-300/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-200" role="status">
                    <WifiOff className="mt-0.5 h-4 w-4 shrink-0" /> {offlineNote}
                  </p>
                )}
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
        <PasswordInput id="su-pw" required minLength={8} value={form.adminPassword} onChange={(e) => set('adminPassword', e.target.value)} autoComplete="new-password" aria-label="Administrator password" />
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
