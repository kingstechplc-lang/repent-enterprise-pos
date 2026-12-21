'use client';
// Repent Enterprise — the mandatory change-password gate (Task 65).
// When an administrator creates a staff account or resets a password, the
// issued credentials are starter-only: at the staff member's next sign-in
// this full-screen animated gate welcomes them, explains WHY (their account,
// their secret), and does not open the app until they have chosen a password
// of their own. Sign-out is the only exit. Offline sign-in is refused for
// flagged accounts (the honest "connect once" branch covers the edge).
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';
import { useApp } from './store';
import { PasswordInput } from './password-input';
import { apiPost, errorMessage } from '@/lib/api-client';
import { saveOfflineTicket, listOfflineTickets } from '@/lib/offline-auth';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { FormDialog } from './shared';
import { useToast } from '@/hooks/use-toast';
import { KeyRound, Check, Loader2, LogOut, ShieldCheck, WifiOff } from 'lucide-react';

/** 0..5 → label + how many of the four segments are lit. */
function scorePassword(pw: string): { score: number; label: string; hint: string } {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  if (pw.length === 0) return { score: 0, label: '', hint: 'At least 8 characters. Longer is stronger.' };
  if (s <= 2) return { score: 2, label: 'Weak', hint: 'Mix upper and lower case, digits or symbols, or go longer.' };
  if (s === 3) return { score: 3, label: 'Fair', hint: 'A little more variety makes it much stronger.' };
  if (s === 4) return { score: 4, label: 'Good', hint: 'Good. One more twist makes it excellent.' };
  return { score: 4, label: 'Strong', hint: 'Excellent — keep it private and never share it.' };
}

export function PasswordGate() {
  const { user, refreshSession, logout } = useApp();
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => scorePassword(pw1), [pw1]);
  const localProblem = busy || done
    ? null
    : pw1.length === 0
      ? null
      : pw1.length < 8
        ? 'Use at least 8 characters.'
        : pw2.length > 0 && pw1 !== pw2
          ? 'The two passwords do not match yet.'
          : null;
  const canSubmit = !busy && !done && pw1.length >= 8 && pw1 === pw2;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/auth/change-password', { newPassword: pw1 });
      // Refresh this device's offline ticket with the NEW password when the
      // staff member opted in at sign-in (a ticket already exists for them).
      // The flag is explicitly false — the password IS now their own.
      const snap = useApp.getState();
      if (user && listOfflineTickets().some((t) => t.userId === user.id)) {
        void saveOfflineTicket({
          identifier: user.username ?? user.email,
          password: pw1,
          user: snap.user ? { ...snap.user, mustChangePassword: false } : null!,
          org: snap.org!,
          branches: snap.branches,
          storefronts: snap.storefronts,
        }).catch(() => {});
      }
      setDone(true);
      window.setTimeout(() => { void refreshSession(); }, 1400);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-navy-950 flex flex-col items-center justify-center p-4">
      {/* Brand background — coherent with the sign-in screen */}
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-navy-950 via-navy-900 to-navy-800" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(75%_55%_at_50%_0%,rgba(217,174,51,0.17),transparent_70%)]" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(rgba(185,204,232,0.06)_1px,transparent_1px)] [background-size:24px_24px]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-16 -right-28 select-none">
        <Image src="/brand/emblem-watermark-gold.png" alt="" width={568} height={330} className="h-auto w-64 -rotate-12 opacity-[0.14] sm:w-80" />
      </div>
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(2,6,23,0.42)_100%)]" />

      <div className="relative z-10 w-full max-w-md">
        <AnimatePresence mode="wait">
          {done ? (
            <motion.div
              key="done"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 22 }}
              className="rounded-2xl border border-emerald-300/40 bg-navy-900/80 p-8 text-center shadow-2xl backdrop-blur"
            >
              <motion.div
                className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-400/15 ring-2 ring-emerald-300"
                initial={{ scale: 0.5 }}
                animate={{ scale: [0.5, 1.12, 1] }}
                transition={{ duration: 0.5 }}
              >
                <Check className="h-8 w-8 text-emerald-300" />
              </motion.div>
              <h1 className="mt-4 text-xl font-bold text-white">Your password is yours</h1>
              <p className="mt-1.5 text-sm text-navy-200">Opening the app…</p>
            </motion.div>
          ) : (
            <motion.div
              key="gate"
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ type: 'spring', stiffness: 200, damping: 24 }}
              className="rounded-2xl border border-navy-700/60 bg-navy-900/85 p-6 sm:p-8 shadow-2xl shadow-navy-950/50 backdrop-blur"
            >
              <div className="flex flex-col items-center text-center">
                <motion.div
                  className="relative flex h-16 w-16 items-center justify-center rounded-full bg-gold-400/15 ring-2 ring-gold-400/80"
                  initial={{ scale: 0.4, rotate: -8 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 220, damping: 16 }}
                >
                  <motion.div
                    animate={{ y: [0, -4, 0] }}
                    transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
                    className="flex items-center justify-center"
                  >
                    <KeyRound className="h-7 w-7 text-gold-300" />
                  </motion.div>
                </motion.div>
                <h1 className="mt-4 text-xl font-bold tracking-tight text-white">
                  {user?.name ? `${user.name.split(' ')[0]}, choose your own password` : 'Choose your own password'}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-navy-200">
                  This account was created with a starter password chosen by your administrator.
                  Pick a new one that only you know — it keeps your account and this business&apos;s
                  records safe, and you only do this once.
                </p>
              </div>

              {user?.offline ? (
                // Defensive: offline sign-in refuses flagged accounts, but if a
                // gate is ever reached offline, stay honest instead of spinning.
                <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <p className="flex items-center gap-2 font-medium"><WifiOff className="h-4 w-4" /> You are offline</p>
                  <p className="mt-1.5">
                    Setting your own password needs the server once. Reconnect this till to the
                    internet, sign in with your starter password, and this gate will open.
                  </p>
                  <Button variant="outline" className="mt-3 w-full" onClick={() => void logout()}>
                    <LogOut className="mr-2 h-4 w-4" /> Sign out
                  </Button>
                </div>
              ) : (
                <form onSubmit={submit} className="mt-6 space-y-4">
                  <motion.div
                    className="space-y-1.5"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.08 }}
                  >
                    <Label htmlFor="gate-pw1" className="text-navy-100">New password</Label>
                    <PasswordInput
                      id="gate-pw1"
                      value={pw1}
                      onChange={(e) => setPw1(e.target.value)}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      aria-label="New password"
                    />
                    {/* Strength meter */}
                    <div className="flex items-center gap-2 pt-1" aria-live="polite">
                      <div className="flex gap-1">
                        {[1, 2, 3, 4].map((seg) => (
                          <motion.span
                            key={seg}
                            className={`h-1.5 w-8 rounded-full ${seg <= strength.score
                              ? strength.score <= 2 ? 'bg-rose-400'
                                : strength.score === 3 ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                              : 'bg-navy-700'}`}
                            animate={seg <= strength.score ? { scaleX: [0.6, 1] } : {}}
                            transition={{ duration: 0.25 }}
                          />
                        ))}
                      </div>
                      {pw1.length > 0 && (
                        <span className={`text-xs font-medium ${
                          strength.score <= 2 ? 'text-rose-300' : strength.score === 3 ? 'text-amber-300' : 'text-emerald-300'
                        }`}>{strength.label}</span>
                      )}
                    </div>
                    <p className="text-xs text-navy-300">{strength.hint}</p>
                  </motion.div>

                  <motion.div
                    className="space-y-1.5"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.16 }}
                  >
                    <Label htmlFor="gate-pw2" className="text-navy-100">Confirm new password</Label>
                    <PasswordInput
                      id="gate-pw2"
                      value={pw2}
                      onChange={(e) => setPw2(e.target.value)}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      aria-label="Confirm new password"
                    />
                  </motion.div>

                  {localProblem && <p className="text-sm text-amber-300" role="status">{localProblem}</p>}
                  {error && <p className="text-sm text-rose-400" role="alert">{error}</p>}

                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.24 }}
                  >
                    <Button type="submit" className="w-full font-semibold" disabled={!canSubmit}>
                      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
                      {busy ? 'Saving…' : 'Save my new password'}
                    </Button>
                    <button
                      type="button"
                      onClick={() => void logout()}
                      className="mt-3 w-full text-center text-xs text-navy-300 underline-offset-4 hover:text-navy-100 hover:underline"
                    >
                      Sign out instead
                    </button>
                  </motion.div>
                </form>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <p className="mt-6 text-center text-xs text-navy-200/80">
          Developed and Powered by <span className="font-medium text-gold-400">KINGSTECH PLC</span>
        </p>
      </div>
    </div>
  );
}

// ============================ Account-menu dialog ============================

/** Self-service "Change password" (account menu): asks for the CURRENT
 *  password (re-verifying the person at the keyboard), sets the new one and
 *  signs every other device out. Not available in an offline session — a
 *  password change needs the server. */
export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, refreshSession } = useApp();
  const { toast } = useToast();
  const [current, setCurrent] = useState('');
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!open) { setCurrent(''); setPw1(''); setPw2(''); } }, [open]);

  const problem = pw1.length === 0
    ? null
    : pw1.length < 8
      ? 'Use at least 8 characters.'
      : pw2.length > 0 && pw1 !== pw2
        ? 'The two passwords do not match yet.'
        : null;
  const canSubmit = !busy && current.length > 0 && pw1.length >= 8 && pw1 === pw2;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      await apiPost('/api/auth/change-password', { currentPassword: current, newPassword: pw1 });
      // Refresh this device's offline ticket with the new password (if the
      // staff member opted in at sign-in and a ticket exists for them).
      const snap = useApp.getState();
      if (user && listOfflineTickets().some((t) => t.userId === user.id) && snap.user && snap.org) {
        await saveOfflineTicket({
          identifier: user.username ?? user.email,
          password: pw1,
          user: snap.user,
          org: snap.org,
          branches: snap.branches,
          storefronts: snap.storefronts,
        }).catch(() => {});
      }
      toast({
        title: 'Password changed',
        description: 'Your password is updated. Other devices have been signed out and must sign in with the new password.',
      });
      onOpenChange(false);
      void refreshSession();
    } catch (err) {
      toast({ title: 'Could not change password', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change password"
      description="Set a new password for your account. Every other device will be signed out."
      icon={<KeyRound className="h-5 w-5" />}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={!canSubmit}>{busy ? 'Saving…' : 'Change password'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        {user?.offline && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            You are in an offline session — changing your password needs the server. Reconnect first.
          </p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="cp-current">Current password</Label>
          <PasswordInput id="cp-current" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" disabled={!!user?.offline} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cp-new">New password</Label>
          <PasswordInput id="cp-new" value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password" disabled={!!user?.offline} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cp-confirm">Confirm new password</Label>
          <PasswordInput id="cp-confirm" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" disabled={!!user?.offline} />
        </div>
        {problem && <p className="text-sm text-muted-foreground" role="status">{problem}</p>}
      </div>
    </FormDialog>
  );
}
