'use client';
// Repent Enterprise — typed frontend API client. Developed and Powered by KINGSTECH PLC.

export class ApiClientError extends Error {
  code: string;
  status: number;
  details?: any;
  constructor(status: number, code: string, message: string, details?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    credentials: 'same-origin',
  });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON */
  }
  if (!res.ok || !body?.ok) {
    throw new ApiClientError(res.status, body?.error?.code ?? 'NETWORK', body?.error?.message ?? 'Request failed.', body?.error?.details);
  }
  return body.data as T;
}

export const apiGet = <T,>(path: string) => request<T>(path);
export const apiPost = <T,>(path: string, data?: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(data ?? {}) });
export const apiPatch = <T,>(path: string, data?: unknown) =>
  request<T>(path, { method: 'PATCH', body: JSON.stringify(data ?? {}) });
export const apiDelete = <T,>(path: string, data?: unknown) =>
  request<T>(path, { method: 'DELETE', body: JSON.stringify(data ?? {}) });

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.code === 'VALIDATION_ERROR' && Array.isArray(err.details)) {
      return err.details.map((d: any) => d.message).join('. ');
    }
    return err.message;
  }
  return (err as Error)?.message ?? 'Something went wrong.';
}
