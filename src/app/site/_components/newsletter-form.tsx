'use client';
// Repent Enterprise — marketing-site newsletter form island (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The subscribe box on the newsletter band (and the blog). Upserts the
// visitor's email through /api/public/site/subscribe; the honest outcomes
// ('subscribed' / 'resubscribed' / 'active') each get their own thank-you.
import { useState } from 'react';
import { BellRing, CheckCircle2, Loader2 } from 'lucide-react';

export function NewsletterForm({ source = 'site' }: { source?: string }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/public/site/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, name, source }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.error?.message ?? 'Something went wrong — please try again.');
        return;
      }
      setDone(json.data?.message ?? 'You are on the list — welcome!');
    } catch {
      setError('Network problem — please check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> {done}
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="w-full max-w-xl" aria-label="Newsletter subscription">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          maxLength={254}
          placeholder="Your email address"
          className="min-w-0 flex-1 rounded-xl border border-navy-200 bg-white px-4 py-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-300/40"
        />
        <button
          type="submit"
          disabled={busy || email.trim().length < 3}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-navy-950 px-6 py-3 text-sm font-bold text-white shadow-md transition hover:bg-navy-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <BellRing className="h-4 w-4" aria-hidden="true" />}
          {busy ? 'Joining…' : 'Subscribe'}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder="First name (optional)"
          className="w-40 rounded-lg border border-navy-100 bg-white px-3 py-1.5 text-[13px] text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none"
        />
        <p className="text-xs text-navy-400">New arrivals, seasonal offers and practical tips. Unsubscribe anytime.</p>
      </div>
      {error && (
        <p role="alert" className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-medium text-rose-700">
          {error}
        </p>
      )}
    </form>
  );
}
