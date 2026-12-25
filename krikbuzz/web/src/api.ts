export const store = {
  get<T>(key: string): T | null { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T; } catch { return null; } },
  set(key: string, value: unknown): void { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } },
  del(key: string): void { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const token = store.get<string>('token');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch { throw new ApiError(0, 'You appear to be offline. Check your connection and try again.'); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (data as { error?: { message?: string } } | null)?.error?.message ?? 'Request failed.');
  return data as T;
}
