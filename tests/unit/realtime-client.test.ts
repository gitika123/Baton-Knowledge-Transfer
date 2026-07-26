import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RealtimeClient, type WebSocketLike } from "@/lib/realtime/client";

/** Minimal fake WebSocket the client's WebSocketLike interface requires. */
class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  readyState = 0; // CONNECTING
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  url: string;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3; // CLOSED
    this.onclose?.();
  }

  /** Test helper: simulate the server accepting the connection. */
  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.();
  }

  /** Test helper: simulate an incoming server frame. */
  simulateMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  /** Test helper: simulate the server dropping the connection. */
  simulateClose(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

function newClient(overrides: Partial<ConstructorParameters<typeof RealtimeClient>[0]> = {}) {
  FakeWebSocket.instances = [];
  return new RealtimeClient({
    wsUrl: "wss://api.butterbase.ai/v1/app_test/realtime",
    getToken: async () => "jwt-token",
    WebSocketImpl: FakeWebSocket,
    baseBackoffMs: 10,
    maxBackoffMs: 40,
    ...overrides,
  });
}

/** Flush the getToken() microtask + any pending timers so the fake socket exists. */
async function tick(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("RealtimeClient (WS mocked)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("connects with the token as a query param", async () => {
    const client = newClient();
    const unsub = client.subscribe("notifications", () => {});
    await tick();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].url).toBe("wss://api.butterbase.ai/v1/app_test/realtime?token=jwt-token");
    unsub();
  });

  it("sends a subscribe message for the table once connected", async () => {
    const client = newClient();
    const unsub = client.subscribe("notifications", () => {});
    await tick();
    const socket = FakeWebSocket.instances[0];
    socket.simulateOpen();
    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0])).toEqual({ type: "subscribe", table: "notifications" });
    unsub();
  });

  it("includes a server-side filter in the subscribe message when given", async () => {
    const client = newClient();
    const unsub = client.subscribe("questions", () => {}, { routed_to_user_id: "marcus" });
    await tick();
    const socket = FakeWebSocket.instances[0];
    socket.simulateOpen();
    expect(JSON.parse(socket.sent[0])).toEqual({ type: "subscribe", table: "questions", filter: { routed_to_user_id: "marcus" } });
    unsub();
  });

  it("dispatches change events to the right table's listeners only", async () => {
    const client = newClient();
    const notifListener = vi.fn();
    const questionsListener = vi.fn();
    const unsub1 = client.subscribe("notifications", notifListener);
    const unsub2 = client.subscribe("questions", questionsListener);
    await tick();
    const socket = FakeWebSocket.instances[0];
    socket.simulateOpen();

    socket.simulateMessage({
      type: "change",
      table: "notifications",
      op: "INSERT",
      record: { id: "notif-1", user_id: "jamie" },
      old_record: null,
      timestamp: "2026-07-07T00:00:00Z",
    });

    expect(notifListener).toHaveBeenCalledTimes(1);
    expect(notifListener.mock.calls[0][0]).toEqual({
      table: "notifications",
      op: "INSERT",
      record: { id: "notif-1", user_id: "jamie" },
      oldRecord: null,
      timestamp: "2026-07-07T00:00:00Z",
    });
    expect(questionsListener).not.toHaveBeenCalled();
    unsub1();
    unsub2();
  });

  it("ignores malformed / non-change frames without throwing", async () => {
    const client = newClient();
    const listener = vi.fn();
    const unsub = client.subscribe("notifications", listener);
    await tick();
    const socket = FakeWebSocket.instances[0];
    socket.simulateOpen();

    expect(() => socket.onmessage?.({ data: "not json" })).not.toThrow();
    socket.simulateMessage({ type: "heartbeat", timestamp: "now" });
    socket.simulateMessage({ type: "connected", app_id: "app_test", role: "butterbase_user" });

    expect(listener).not.toHaveBeenCalled();
    unsub();
  });

  it("auto-reconnects with backoff after the socket closes unexpectedly", async () => {
    const client = newClient();
    const unsub = client.subscribe("notifications", () => {});
    await tick();
    FakeWebSocket.instances[0].simulateOpen();
    FakeWebSocket.instances[0].simulateClose();

    expect(FakeWebSocket.instances).toHaveLength(1);
    await tick(10); // baseBackoffMs
    expect(FakeWebSocket.instances).toHaveLength(2);
    unsub();
  });

  it("re-subscribes every active table after a reconnect", async () => {
    const client = newClient();
    const listener = vi.fn();
    const unsub = client.subscribe("notifications", listener);
    await tick();
    FakeWebSocket.instances[0].simulateOpen();
    FakeWebSocket.instances[0].simulateClose();

    await tick(10);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const secondSocket = FakeWebSocket.instances[1];
    secondSocket.simulateOpen();
    expect(secondSocket.sent).toHaveLength(1);
    expect(JSON.parse(secondSocket.sent[0])).toEqual({ type: "subscribe", table: "notifications" });
    unsub();
  });

  it("stops reconnecting once close() is called", async () => {
    const client = newClient();
    const unsub = client.subscribe("notifications", () => {});
    await tick();
    FakeWebSocket.instances[0].simulateOpen();
    unsub();
    client.close();
    FakeWebSocket.instances[0].simulateClose();
    await tick(1000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("sends unsubscribe and stops dispatching once the last listener for a table is removed", async () => {
    const client = newClient();
    const listener = vi.fn();
    const unsub = client.subscribe("notifications", listener);
    await tick();
    const socket = FakeWebSocket.instances[0];
    socket.simulateOpen();
    expect(socket.sent).toHaveLength(1);

    unsub();
    expect(JSON.parse(socket.sent[1])).toEqual({ type: "unsubscribe", table: "notifications" });

    socket.simulateMessage({
      type: "change",
      table: "notifications",
      op: "INSERT",
      record: { id: "notif-2" },
      old_record: null,
      timestamp: "now",
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it("falls back to no token query param when getToken resolves null", async () => {
    const client = newClient({ getToken: async () => null });
    const unsub = client.subscribe("notifications", () => {});
    await tick();
    expect(FakeWebSocket.instances[0].url).toBe("wss://api.butterbase.ai/v1/app_test/realtime");
    unsub();
  });
});
