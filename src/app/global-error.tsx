'use client';
// Repent Enterprise — global (last-resort) error boundary (Task 66).
// Developed and Powered by KINGSTECH PLC.
//
// This boundary only renders when the ROOT LAYOUT itself throws — the
// route-level src/app/error.tsx handles everything else first. Its single
// job: replace Next.js's raw white "Application error" screen with a
// branded, recoverable one, styled inline so it cannot depend on any
// component that may have just failed.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  function reload() {
    window.location.reload();
  }

  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#ffffff', color: '#0f172a' }}>
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ width: '100%', maxWidth: '28rem', border: '1px solid #e2e8f0', borderRadius: '0.75rem', padding: '1.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
            <h1 style={{ fontSize: '1.125rem', fontWeight: 600, margin: '0 0 0.25rem' }}>Repent Enterprise could not start</h1>
            <p style={{ fontSize: '0.875rem', color: '#475569', margin: '0 0 1rem' }}>
              An unexpected error stopped the app. This is usually fixed by a reload — queued offline sales are safe on this device.
            </p>
            <div style={{ border: '1px solid #fde68a', background: '#fffbeb', color: '#92400e', borderRadius: '0.5rem', padding: '0.625rem', fontSize: '0.875rem', marginBottom: '1rem' }}>
              If you are offline, reconnect once and reload — after that the app keeps working offline on this device.
            </div>
            <button
              onClick={reload}
              style={{ width: '100%', padding: '0.625rem 1rem', borderRadius: '0.5rem', border: 'none', background: '#059669', color: '#fff', fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}
            >
              Reload the app
            </button>
            {error.digest && (
              <p style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.75rem', wordBreak: 'break-all' }}>
                Error reference: {error.digest}
              </p>
            )}
            <p style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid #e2e8f0' }}>
              Developed and Powered by <span style={{ fontWeight: 600 }}>KINGSTECH PLC</span>
            </p>
          </div>
        </div>
      </body>
    </html>
  );
}
