'use client';
// Repent Enterprise — marketing-site contact form island (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The only client JS on the contact section: a honeypot-guarded form that
// submits JSON to /api/public/site/contact and lands the visitor's words in
// the owner's Website & Content → Inbox. Errors (validation, rate limit)
// render inline and honestly; success replaces the form with a thank-you
// card plus "send another".
import { useState } from 'react';
import { CheckCircle2, Loader2, Send } from 'lucide-react';

export function ContactForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (message.trim().length < 10) {
      setError('Please tell us a little more — at least 10 characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/public/site/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, phone, subject, message, website }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.error?.message ?? 'Something went wrong — please try again, or call us instead.');
        return;
      }
      setDone(true);
    } catch {
      setError('Network problem — please check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </span>
        <h3 className="mt-4 font-serif text-xl font-bold text-navy-900">Message received — thank you!</h3>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-navy-600">
          Our team will be in touch shortly. If it is urgent, call or WhatsApp us — we answer fast.
        </p>
        <button
          type="button"
          onClick={() => { setDone(false); setMessage(''); setSubject(''); }}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-navy-800"
        >
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-4" noValidate={false}>
      {/* Honeypot: invisible to humans, irresistible to bots. */}
      <input
        type="text"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        name="website"
    autoComplete="off"
        tabIndex={-1}
        aria-hidden="true"
        className="absolute left-[-9999px] h-0 w-0 opacity-0"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-bold text-navy-800">Your name <span className="text-gold-600">*</span></span>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="e.g. Ama Mensah"
            className="w-full rounded-xl border border-navy-200 bg-white px-4 py-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-300/40"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-bold text-navy-800">Phone or WhatsApp</span>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={40}
            inputMode="tel"
            placeholder="024 000 0000"
            className="w-full rounded-xl border border-navy-200 bg-white px-4 py-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-300/40"
          />
        </label>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-bold text-navy-800">Email</span>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          maxLength={254}
          placeholder="you@example.com (so we can reply)"
          className="w-full rounded-xl border border-navy-200 bg-white px-4 py-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-300/40"
        />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-bold text-navy-800">Subject</span>
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          maxLength={200}
          placeholder="e.g. Bulk order enquiry"
          className="w-full rounded-xl border border-navy-200 bg-white px-4 py-3 text-sm text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-300/40"
        />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-bold text-navy-800">How can we help? <span className="text-gold-600">*</span></span>
        <textarea
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={5}
          maxLength={4000}
          placeholder="Tell us what you need — orders, wholesale quotes, product advice…"
          className="w-full resize-y rounded-xl border border-navy-200 bg-white px-4 py-3 text-sm leading-relaxed text-navy-900 placeholder:text-navy-300 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-300/40"
        />
      </label>
      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-navy-400">Your message goes straight to our team — no mailing list, no spam.</p>
        <button
          type="submit"
          disabled={busy || name.trim().length === 0 || message.trim().length < 10}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 px-6 py-3 text-sm font-bold text-navy-950 shadow-md shadow-gold-500/20 transition hover:from-gold-400 hover:to-gold-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          {busy ? 'Sending…' : 'Send message'}
        </button>
      </div>
    </form>
  );
}
