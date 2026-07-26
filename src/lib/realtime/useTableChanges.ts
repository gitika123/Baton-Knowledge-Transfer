"use client";

/**
 * Shared realtime subscription hook (spec item 3 — "Same client
 * reused for `questions` (Marcus's queue updates live)"). Feature-flagged by
 * `NEXT_PUBLIC_REALTIME_BACKEND` — a no-op when unset/`"poll"` (the default,
 * and what tests run against), so callers keep their existing polling
 * `useEffect`/`setInterval` as the fallback path.
 */
import { useEffect, useRef } from "react";
import { RealtimeClient, type ChangeEvent } from "./client";

let sharedClient: RealtimeClient | null = null;

/** True when the app should use realtime (vs. polling). Read directly via
 * `process.env.NEXT_PUBLIC_*` (not the server-only `@/config`) so Next.js
 * inlines it correctly in the client bundle. */
export function isRealtimeEnabled(): boolean {
  return process.env.NEXT_PUBLIC_REALTIME_BACKEND === "butterbase";
}

function getSharedClient(): RealtimeClient | null {
  const appId = process.env.NEXT_PUBLIC_BUTTERBASE_APP_ID;
  if (!appId) {
    console.warn("[realtime] NEXT_PUBLIC_REALTIME_BACKEND=butterbase but NEXT_PUBLIC_BUTTERBASE_APP_ID is unset — falling back to no realtime.");
    return null;
  }
  if (!sharedClient) {
    sharedClient = new RealtimeClient({
      wsUrl: `wss://api.butterbase.ai/v1/${appId}/realtime`,
      getToken: async () => {
        try {
          const res = await fetch("/api/realtime/token", { credentials: "same-origin" });
          if (!res.ok) return null;
          const data = (await res.json()) as { token?: string };
          return data.token ?? null;
        } catch {
          return null;
        }
      },
    });
  }
  return sharedClient;
}

/** Test-only: drop the module-level singleton so a fresh one is built next call. */
export function _resetSharedRealtimeClientForTests(): void {
  sharedClient = null;
}

export interface UseTableChangesOptions<T> {
  /** Client-side predicate applied to `record` before `onChange` fires (e.g. `r => r.user_id === me`). */
  filter?: (record: T) => boolean;
  /** Server-side equality filter, forwarded as-is in the subscribe message. */
  serverFilter?: Record<string, unknown>;
  /** Set false to skip subscribing even when the realtime flag is on. Default true. */
  enabled?: boolean;
}

/**
 * Subscribe to `table` change events while `NEXT_PUBLIC_REALTIME_BACKEND=butterbase`.
 * No-op (never connects) otherwise. `onChange`/`filter` are read from refs so
 * callers don't need to memoize them — only `table`/`enabled` changes
 * re-subscribe.
 */
export function useTableChanges<T = Record<string, unknown>>(
  table: string,
  onChange: (event: ChangeEvent<T>) => void,
  options?: UseTableChangesOptions<T>,
): void {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const filterRef = useRef(options?.filter);
  filterRef.current = options?.filter;

  const enabled = (options?.enabled ?? true) && isRealtimeEnabled();

  useEffect(() => {
    if (!enabled) return;
    const client = getSharedClient();
    if (!client) return;

    const unsubscribe = client.subscribe<T>(
      table,
      (event) => {
        if (event.record && filterRef.current && !filterRef.current(event.record)) return;
        onChangeRef.current(event);
      },
      options?.serverFilter,
    );
    return unsubscribe;
    // onChange/filter are read via refs above — only table/enabled should re-subscribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, enabled]);
}
