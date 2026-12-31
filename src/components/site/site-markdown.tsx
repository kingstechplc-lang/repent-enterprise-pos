'use client';
// Repent Enterprise — shared markdown renderer for WEBSITE content (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// One GFM renderer for every website-content surface: the public blog post
// body, the custom-page body, and the admin editor's live preview — so what
// the owner previews is byte-for-byte what the public reads. The AI module's
// renderer (Task 76) stays separate: it normalizes model-emitted HTML habits,
// which must never touch human-written copy.
//
// Brand discipline: variant="public" styles for the always-light marketing
// site (navy headings, gold links/blockquotes, navy code consoles);
// variant="admin" uses the app's theme tokens so the preview adapts to the
// signed-in staff member's light/dark theme.
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';

export function SiteMarkdown({ children, variant = 'public', className = '' }: { children: string; variant?: 'public' | 'admin'; className?: string }) {
  const isPublic = variant === 'public';
  const body = isPublic ? 'text-navy-600' : 'text-muted-foreground';
  const heading = isPublic ? 'text-navy-900' : 'text-foreground';
  const border = isPublic ? 'border-navy-100' : 'border-border';

  const components = {
    h1: ({ node, ...props }: any) => (
      <h2 {...props} className={`mt-8 mb-3 font-serif text-2xl font-extrabold tracking-tight ${heading} first:mt-0`} />
    ),
    h2: ({ node, ...props }: any) => (
      <h2 {...props} className={`mt-8 mb-3 font-serif text-2xl font-extrabold tracking-tight ${heading} first:mt-0`} />
    ),
    h3: ({ node, ...props }: any) => (
      <h3 {...props} className={`mt-6 mb-2 font-serif text-xl font-bold tracking-tight ${heading}`} />
    ),
    h4: ({ node, ...props }: any) => <h4 {...props} className={`mt-5 mb-2 text-base font-bold ${heading}`} />,
    h5: ({ node, ...props }: any) => <h5 {...props} className={`mt-4 mb-2 text-sm font-bold ${heading}`} />,
    h6: ({ node, ...props }: any) => <h6 {...props} className={`mt-4 mb-2 text-sm font-semibold ${heading}`} />,
    p: ({ node, ...props }: any) => <p {...props} className={`my-3 leading-relaxed ${body}`} />,
    a: ({ node, href, children, ...props }: any) => (
      <a
        href={href}
        {...(href && /^https?:/i.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        className={`font-semibold text-gold-600 underline decoration-gold-400/60 underline-offset-2 transition hover:text-gold-700 ${isPublic ? '' : 'dark:text-gold-300 dark:hover:text-gold-200'}`}
        {...props}
      >
        {children}
      </a>
    ),
    ul: ({ node, ...props }: any) => <ul {...props} className={`my-3 space-y-1.5 pl-5 ${body}`} style={{ listStyleType: 'disc' }} />,
    ol: ({ node, ...props }: any) => <ol {...props} className={`my-3 space-y-1.5 pl-5 ${body}`} style={{ listStyleType: 'decimal' }} />,
    li: ({ node, ...props }: any) => <li {...props} className="leading-relaxed" />,
    strong: ({ node, ...props }: any) => <strong {...props} className={`font-bold ${isPublic ? 'text-navy-900' : 'text-foreground'}`} />,
    em: ({ node, ...props }: any) => <em {...props} className="italic" />,
    hr: ({ node, ...props }: any) => <hr {...props} className={`my-6 border-t ${border}`} />,
    blockquote: ({ node, ...props }: any) => (
      <blockquote
        className={`my-4 rounded-r-xl border-l-4 border-gold-500 bg-gold-50 px-4 py-2 [&>p]:my-1.5 [&>p]:text-navy-700 ${isPublic ? '' : 'dark:bg-gold-500/10 dark:[&>p]:text-navy-100'}`}
        {...props}
      />
    ),
    pre: ({ node, children }: any) => {
      // The already-mapped <code> child carries the raw text + language.
      const codeEl: any = Array.isArray(children) ? children[0] : children;
      const raw = codeEl?.props?.children;
      const lang = /language-([\w-]+)/.exec(codeEl?.props?.className ?? '')?.[1];
      return (
        <div className="relative my-4 overflow-hidden rounded-xl border border-navy-800/60 bg-navy-950 shadow-sm">
          {lang && (
            <span
              aria-hidden="true"
              className="absolute right-0 top-0 rounded-bl-md bg-navy-900 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-gold-300"
            >
              {lang}
            </span>
          )}
          <pre className="overflow-x-auto p-4 text-[12.5px] leading-relaxed text-navy-50" style={{ scrollbarWidth: 'thin' }}>
            <code className="font-mono">{raw}</code>
          </pre>
        </div>
      );
    },
    code: ({ node, children, ...props }: any) => (
      <code
        className={`rounded-md px-1.5 py-0.5 font-mono text-[0.85em] ${isPublic ? 'bg-navy-50 text-navy-800' : 'bg-muted text-foreground'}`}
        {...props}
      >
        {children}
      </code>
    ),
    table: ({ node, children, ...props }: any) => (
      <div
        className="my-4 w-full max-w-full overflow-x-auto rounded-xl border border-navy-100 bg-white shadow-sm"
        style={{ scrollbarWidth: 'thin' }}
      >
        <table className="w-full border-collapse text-[13.5px]" {...props}>
          {children}
        </table>
      </div>
    ),
    thead: ({ node, ...props }: any) => <thead {...props} />,
    tbody: ({ node, ...props }: any) => <tbody className="divide-y divide-navy-100" {...props} />,
    tr: ({ node, ...props }: any) => <tr {...props} />,
    th: ({ node, align, ...props }: any) => (
      <th
        className="bg-navy-900 px-3 py-2.5 text-left font-semibold whitespace-nowrap text-white"
        style={align ? { textAlign: align as 'left' | 'center' | 'right' } : undefined}
        {...props}
      />
    ),
    td: ({ node, align, ...props }: any) => (
      <td
        className={`px-3 py-2 align-top text-navy-600 [word-break:break-word] ${isPublic ? '' : 'dark:text-navy-100'}`}
        style={align ? { textAlign: align as 'left' | 'center' | 'right' } : undefined}
        {...props}
      />
    ),
    img: ({ node, alt, src, ...props }: any) => (
      <img
        src={typeof src === 'string' ? src : undefined}
        alt={alt ?? ''}
        loading="lazy"
        className="my-4 max-w-full rounded-xl border border-navy-100"
        {...props}
      />
    ),
    input: ({ node, checked, type, ...props }: any) =>
      type === 'checkbox' ? (
        // GFM task-list checkbox — read-only presentation (never mutable).
        <input type="checkbox" checked={!!checked} readOnly disabled aria-hidden="true" className="mr-1.5 h-3.5 w-3.5 accent-gold-500 align-middle" />
      ) : null,
  };

  return (
    <div className={`site-markdown ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={components as never}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
