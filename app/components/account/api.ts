'use client';
// Browser side of the account API. Session cookies are HttpOnly; nothing
// secret is stored in the browser.
import { useEffect, useState } from 'react';

export interface Me { accounts: boolean; user?: { id: string; email: string; name: string | null } | null; workspaces?: { id: string; name: string; role: string }[] }
export interface ProjectInfo { id: string; workspaceId: string; name: string; domain: string; startUrl: string; profile: string; createdAt: string; archivedAt: string | null }

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, { ...rest, credentials: 'same-origin', headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(rest.headers || {}) }, body: json !== undefined ? JSON.stringify(json) : rest.body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as T;
}

let mePromise: Promise<Me> | null = null;
export function loadMe(force = false): Promise<Me> {
  if (!mePromise || force) mePromise = api<Me>('/api/me').catch(() => ({ accounts: false }));
  return mePromise;
}

export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { let live = true; void loadMe().then((m) => { if (live) setMe(m); }); return () => { live = false; }; }, []);
  return me;
}

export const signInHref = (returnTo = '/') => `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;

export async function signOut() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  mePromise = null;
  window.location.href = '/';
}
