'use client';
// Repent Enterprise — marketing-site scroll reveal (Task 79).
// Developed and Powered by KINGSTECH PLC.
//
// Reuses the global .reveal-pending/.reveal-in CSS contract already shipped
// for the storefront (globals.css) so reduced-motion users are respected
// there too. Small local island — deliberately not imported from the shop's
// larger client bundle.
import { useEffect, useRef, type ReactNode } from 'react';

export function Reveal({
  children,
  className,
  delay,
  as = 'div',
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: 'div' | 'li' | 'article' | 'section';
}) {
  const Tag = as;
  // Dynamic tag means a statically-typed ref is not assignable across all
  // variants — one component, several host elements.
  const ref = useRef<any>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Above the fold right now → skip the animation entirely (no flash).
    if (el.getBoundingClientRect().top < window.innerHeight * 0.92) return;
    el.classList.add('reveal-pending');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            el.classList.remove('reveal-pending');
            el.classList.add('reveal-in');
            io.disconnect();
          }
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.06 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      el.classList.remove('reveal-pending', 'reveal-in');
    };
  }, []);

  return (
    <Tag ref={ref} className={className} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </Tag>
  );
}
