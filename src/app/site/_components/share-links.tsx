'use client';
// Repent Enterprise — public blog share buttons island (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// WhatsApp / Facebook / X share intents (plain links — no JS needed to open
// them) plus a copy-link button that reports honestly what it did.
import { useState } from 'react';
import { Check, Link2, MessageCircle, Share2 } from 'lucide-react';

export function ShareLinks({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked (permissions, http): the URL stays selectable in
      // the address bar; nothing to fake here.
    }
  };

  const share = encodeURIComponent(url);
  const text = encodeURIComponent(title);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-navy-400">
        <Share2 className="h-3.5 w-3.5" aria-hidden="true" /> Share
      </span>
      <a
        href={`https://wa.me/?text=${text}%20${share}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Share on WhatsApp"
        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-[13px] font-bold text-white shadow-sm transition hover:bg-emerald-700"
      >
        <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
      </a>
      <a
        href={`https://www.facebook.com/sharer/sharer.php?u=${share}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Share on Facebook"
        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1877F2] px-3.5 py-2 text-[13px] font-bold text-white shadow-sm transition hover:brightness-110"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true"><path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.24 10.13 24v-8.44H7.08v-3.55h3.04V9.41c0-3.02 1.8-4.7 4.54-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.95.93-1.95 1.89v2.26h3.32l-.53 3.55h-2.8V24C19.61 23.24 24 18.1 24 12.07Z"/></svg>
        Facebook
      </a>
      <a
        href={`https://twitter.com/intent/tweet?url=${share}&text=${text}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Share on X"
        className="inline-flex items-center gap-1.5 rounded-xl bg-navy-950 px-3.5 py-2 text-[13px] font-bold text-white shadow-sm transition hover:bg-navy-800"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.22-6.82-5.96 6.82H1.66l7.73-8.84L1.25 2.25h6.82l4.71 6.23 5.46-6.23Zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64Z"/></svg>
        X
      </a>
      <button
        type="button"
        onClick={copy}
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-xl border border-navy-200 bg-white px-3.5 py-2 text-[13px] font-bold text-navy-700 shadow-sm transition hover:border-gold-400 hover:text-gold-700"
      >
        {copied ? (
          <>
            <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" /> Link copied
          </>
        ) : (
          <>
            <Link2 className="h-4 w-4" aria-hidden="true" /> Copy link
          </>
        )}
      </button>
    </div>
  );
}
