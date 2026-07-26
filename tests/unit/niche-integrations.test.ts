import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { sendEscalationPing } from "@/lib/niche/integrations";

const ENV_KEYS = [
  "INTEGRATIONS_BACKEND",
  "BUTTERBASE_API_URL",
  "BUTTERBASE_API_KEY",
  "DISCORD_ESCALATION_CHANNEL",
  "DISCORD_INTEGRATION_USER_ID",
  "DISCORD_SEND_MESSAGE_TOOL",
] as const;

function pingInput() {
  return {
    expertName: "Marcus",
    askerName: "Jamie",
    questionText: "Jamie hit a wall on CDN failover",
    deepLink: "/ask?questionId=q-123",
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("sendEscalationPing (Butterbase integrations, C1)", () => {
  let originalEnv: Record<string, string | undefined>;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalEnv = {};
    for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (originalEnv[k] === undefined) delete process.env[k];
      else process.env[k] = originalEnv[k];
    }
    globalThis.fetch = originalFetch;
  });

  it("no-op when INTEGRATIONS_BACKEND is not 'butterbase'", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
    await sendEscalationPing(pingInput());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no-op + never throws when butterbase enabled but required env vars are missing", async () => {
    process.env.INTEGRATIONS_BACKEND = "butterbase";
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
    await expect(sendEscalationPing(pingInput())).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  function setFullEnv() {
    process.env.INTEGRATIONS_BACKEND = "butterbase";
    process.env.BUTTERBASE_API_URL = "https://api.butterbase.ai/v1/app_test";
    process.env.BUTTERBASE_API_KEY = "bb_sk_test";
    process.env.DISCORD_ESCALATION_CHANNEL = "channel-123";
    process.env.DISCORD_INTEGRATION_USER_ID = "user-abc";
  }

  it("sends the correct payload shape when fully configured", async () => {
    setFullEnv();
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ successful: true, data: {} }));
    globalThis.fetch = fetchMock as any;

    await sendEscalationPing(pingInput());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.butterbase.ai/v1/app_test/integrations/execute");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer bb_sk_test");
    const body = JSON.parse(init.body);
    expect(body.toolName).toBe("DISCORDBOT_CREATE_MESSAGE");
    expect(body.userId).toBe("user-abc");
    expect(body.params.channel_id).toBe("channel-123");
    expect(body.params.content).toContain("Marcus");
    expect(body.params.content).toContain("Jamie");
    expect(body.params.content).toContain("CDN failover");
    expect(body.params.content).toContain("/ask?questionId=q-123");
  });

  it("honors DISCORD_SEND_MESSAGE_TOOL override", async () => {
    setFullEnv();
    process.env.DISCORD_SEND_MESSAGE_TOOL = "DISCORD_SEND_MESSAGE_LEGACY";
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ successful: true, data: {} }));
    globalThis.fetch = fetchMock as any;

    await sendEscalationPing(pingInput());

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.toolName).toBe("DISCORD_SEND_MESSAGE_LEGACY");
  });

  it("swallows a non-ok HTTP response instead of throwing", async () => {
    setFullEnv();
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("boom", { status: 500 }));
    globalThis.fetch = fetchMock as any;

    await expect(sendEscalationPing(pingInput())).resolves.toBeUndefined();
  });

  it("swallows a soft failure (successful: false) instead of throwing", async () => {
    setFullEnv();
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonRes({ successful: false, error: { code: "INTEGRATIONS_EXECUTION_FAILED", message: "no connected account" } }),
    );
    globalThis.fetch = fetchMock as any;

    await expect(sendEscalationPing(pingInput())).resolves.toBeUndefined();
  });

  it("swallows a network error instead of throwing", async () => {
    setFullEnv();
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("network down"));
    globalThis.fetch = fetchMock as any;

    await expect(sendEscalationPing(pingInput())).resolves.toBeUndefined();
  });
});
