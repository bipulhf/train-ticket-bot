// Fetch helpers with the optional UI password.
export let token = localStorage.getItem('tb_token') ?? '';

export function setToken(t: string): void {
  token = t;
  localStorage.setItem('tb_token', t);
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['authorization'] = `Bearer ${token}`;
  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `HTTP ${res.status}`, res.status);
  return body as T;
}

export function withToken(link: string): string {
  return link.startsWith('/') && token ? `${link}?token=${encodeURIComponent(token)}` : link;
}
