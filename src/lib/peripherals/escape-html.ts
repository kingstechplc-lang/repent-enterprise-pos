// Repent Enterprise — HTML escaping for print documents.
// Developed and Powered by KINGSTECH PLC.

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
