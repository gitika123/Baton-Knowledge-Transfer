/**
 * Browser-side Butterbase realtime WebSocket client (Act 4).
 * Protocol verified against the Butterbase platform docs
 * ("Core Concepts / Realtime") + the Butterbase docs §Realtime:
 *
 *   wss://api.butterbase.ai/v1/{app_id}/realtime?token=<end-user JWT>
 *   → client: {"type":"subscribe","table":"notifications","filter"?:{...}}
 *   ← server: {"type":"connected"|"subscribed"|"change"|"heartbeat"|"error", ...}
 *   ← server: {"type":"change","table":...,"op":"INSERT"|"UPDATE"|"DELETE","record":...,"old_record":...,"timestamp":...}
 *
 * Feature-flagged at the call site via `NEXT_PUBLIC_REALTIME_BACKEND` — this
 * module itself doesn't read that flag; `useTableChanges` does, so plain
 * `RealtimeClient` unit tests don't need env plumbing.
 */

export type ChangeOp = "INSERT" | "UPDATE" | "DELETE";

export interface ChangeEvent<T = Record<string, unknown>> {
  table: string;
  op: ChangeOp;
  record: T | null;
  oldRecord: T | null;
  timestamp: string;
}

export type ChangeListener<T = Record<string, unknown>> = (event: ChangeEvent<T>) => void;

interface Subscription {
  table: string;
  filter?: Record<string, unknown>;
  listeners: Set<ChangeListener>;
}

/**
 * The minimal subset of the browser `WebSocket` interface this client
 * depends on — kept small (rather than `typeof WebSocket`) so tests can
 * inject a plain mock class without needing to structurally match every
 * static member of the real DOM type.
 */
export interface WebSocketLike {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

const READY_STATE_CONNECTING = 0;
const READY_STATE_OPEN = 1;

export interface RealtimeClientOptions {
  /** Full WS URL, e.g. `wss://api.butterbase.ai/v1/{app_id}/realtime`. */
  wsUrl: string;
  /** Resolves the end-user access token used as the `?token=` query param. Called on every (re)connect. */
  getToken: () => Promise<string | null>;
  /** Injectable for tests; defaults to the global `WebSocket` (browser only). */
  WebSocketImpl?: new (url: string) => WebSocketLike;
  /** Base reconnect delay in ms (doubles each attempt, capped by maxBackoffMs). Default 500. */
  baseBackoffMs?: number;
  /** Reconnect delay cap in ms. Default 15000. */
  maxBackoffMs?: number;
}

/**
 * A small reconnecting WS client with per-table subscriptions. One instance
 * is meant to be shared app-wide (see `useTableChanges`), since Butterbase's
 * realtime protocol multiplexes any number of table subscriptions over a
 * single connection.
 */
export class RealtimeClient {
  private ws: WebSocketLike | null = null;
  private subscriptions = new Map<string, Subscription>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;
  private connectPromise: Promise<void> | null = null;

  constructor(private readonly opts: RealtimeClientOptions) {}

  /** Connect (idempotent — safe to call multiple times while connecting/connected). */
  async connect(): Promise<void> {
    if (this.ws && (this.ws.readyState === READY_STATE_OPEN || this.ws.readyState === READY_STATE_CONNECTING)) {
      return this.connectPromise ?? Promise.resolve();
    }
    this.closedByUser = false;
    // Only reference the global `WebSocket` when no impl was injected — keeps
    // this class usable (and testable) in environments with no global WS.
    const WS = this.opts.WebSocketImpl ?? (WebSocket as unknown as new (url: string) => WebSocketLike);
    const token = await this.opts.getToken();
    const url = token ? `${this.opts.wsUrl}?token=${encodeURIComponent(token)}` : this.opts.wsUrl;

    this.connectPromise = new Promise((resolve) => {
      const socket = new WS(url);
      this.ws = socket;

      socket.onopen = () => {
        this.reconnectAttempts = 0;
        // Re-subscribe every table we already have listeners for (covers reconnects).
        for (const sub of this.subscriptions.values()) {
          this.sendSubscribe(sub);
        }
        resolve();
      };

      socket.onmessage = (event: { data: unknown }) => {
        this.handleMessage(typeof event.data === "string" ? event.data : String(event.data));
      };

      socket.onerror = () => {
        // onclose fires right after in browsers; reconnect is scheduled there.
      };

      socket.onclose = () => {
        this.ws = null;
        if (!this.closedByUser) this.scheduleReconnect();
      };
    });

    return this.connectPromise;
  }

  /**
   * Subscribe to change events for `table`. Returns an unsubscribe function.
   * `filter` is passed through to the server as-is (per-column equality
   * filters, e.g. `{ user_id: "jamie" }`) — this is in ADDITION to, not a
   * replacement for, client-side filtering (RLS isn't necessarily configured
   * on every table yet, so callers should still check fields on the record).
   */
  subscribe<T = Record<string, unknown>>(
    table: string,
    listener: ChangeListener<T>,
    filter?: Record<string, unknown>,
  ): () => void {
    let sub = this.subscriptions.get(table);
    if (!sub) {
      sub = { table, filter, listeners: new Set() };
      this.subscriptions.set(table, sub);
      void this.connect().then(() => this.sendSubscribe(sub!));
    } else if (filter) {
      sub.filter = filter;
    }
    sub.listeners.add(listener as ChangeListener);

    return () => {
      const current = this.subscriptions.get(table);
      if (!current) return;
      current.listeners.delete(listener as ChangeListener);
      if (current.listeners.size === 0) {
        this.subscriptions.delete(table);
        if (this.ws?.readyState === READY_STATE_OPEN) {
          this.ws.send(JSON.stringify({ type: "unsubscribe", table }));
        }
      }
    };
  }

  /** Close the connection and stop reconnecting. */
  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  private sendSubscribe(sub: Subscription): void {
    if (this.ws?.readyState !== READY_STATE_OPEN) return;
    this.ws.send(
      JSON.stringify(
        sub.filter ? { type: "subscribe", table: sub.table, filter: sub.filter } : { type: "subscribe", table: sub.table },
      ),
    );
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const base = this.opts.baseBackoffMs ?? 500;
    const max = this.opts.maxBackoffMs ?? 15_000;
    const delay = Math.min(base * 2 ** this.reconnectAttempts, max);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private handleMessage(raw: string): void {
    let msg: { type?: string; table?: string; op?: ChangeOp; record?: unknown; old_record?: unknown; timestamp?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type !== "change" || !msg.table || !msg.op) return;

    const sub = this.subscriptions.get(msg.table);
    if (!sub) return;

    const event: ChangeEvent = {
      table: msg.table,
      op: msg.op,
      record: (msg.record as Record<string, unknown> | null) ?? null,
      oldRecord: (msg.old_record as Record<string, unknown> | null) ?? null,
      timestamp: msg.timestamp ?? new Date().toISOString(),
    };
    for (const listener of sub.listeners) listener(event);
  }
}
