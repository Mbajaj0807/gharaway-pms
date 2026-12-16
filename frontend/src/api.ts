import { useCallback, useEffect, useState } from "react";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Json = any;

/** Fired when the server says this device isn't logged in. */
export const LOGGED_OUT = "logged-out";

/** Fired after nights were blocked from outside the page that shows them. */
export const CALENDAR_CHANGED = "calendar-changed";

export function useReloadOnCalendarChange(reload: () => unknown): void {
  useEffect(() => {
    const on = () => void reload();
    window.addEventListener(CALENDAR_CHANGED, on);
    return () => window.removeEventListener(CALENDAR_CHANGED, on);
  }, [reload]);
}

async function read<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !res.url.endsWith("/api/login")) window.dispatchEvent(new Event(LOGGED_OUT));
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data as T;
}

export const upload = async <T = Json>(path: string, file: File): Promise<T> =>
  read<T>(await fetch(`/api${path}`, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: file }));

export async function api<T = Json>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  return read<T>(res);
}

/** Load a GET endpoint; reload() refetches. */
export function useApi<T = Json>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}
