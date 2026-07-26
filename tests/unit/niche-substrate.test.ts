import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { recordEscalationLearning, upsertSourceArtifact, searchMemory, listMemory, findRelevantMemory } from "@/lib/niche/substrate";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";

const ENV_KEYS = ["SUBSTRATE_BACKEND", "SUBSTRATE_API_KEY", "SUBSTRATE_API_URL", "LLM_ADAPTER"] as const;

function learningInput() {
  return {
    question: "Should we fail over to the backup CDN?",
    answerSummary: "Yes, fail over when rebuffering exceeds 2% for 5 minutes.",
    expertName: "Marcus Webb",
    factGraphId: "fact-abc123",
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("Butterbase Substrate — Baton's Brain", () => {
  let originalEnv: Record<string, string | undefined>;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalEnv = {};
    for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    originalFetch = globalThis.fetch;
    _resetLlmClient();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (originalEnv[k] === undefined) delete process.env[k];
      else process.env[k] = originalEnv[k];
    }
    globalThis.fetch = originalFetch;
    _resetLlmClient();
  });

  describe("recordEscalationLearning", () => {
    it("no-op when SUBSTRATE_BACKEND is not 'butterbase'", async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as any;
      await recordEscalationLearning(learningInput());
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("no-op + never throws when enabled but SUBSTRATE_API_KEY is missing", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as any;
      await expect(recordEscalationLearning(learningInput())).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends the correct record_learning payload shape and returns the learning_id", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(
        jsonRes({ action_id: "act_1", verdict: {}, requires_approval: false, result: { learning_id: "lrn_1" } }),
      );
      globalThis.fetch = fetchMock as any;

      await expect(recordEscalationLearning(learningInput())).resolves.toBe("lrn_1");

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.butterbase.ai/v1/me/substrate/actions/propose");
      expect(init.method).toBe("POST");
      expect(init.headers.Authorization).toBe("Bearer bb_sub_test");
      const body = JSON.parse(init.body);
      expect(body.capability).toBe("record_learning");
      expect(body.payload.title).toContain("Should we fail over");
      expect(body.payload.description).toContain("fail over when rebuffering");
      expect(body.payload.resolution_taken).toContain("Marcus Webb");
      expect(body.payload.source_artifact_id).toBeUndefined();
      expect(body.idempotency_key).toBe("baton-escalation:fact-abc123");
    });

    it("includes source_artifact_id when provided", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ action_id: "act_1" }));
      globalThis.fetch = fetchMock as any;

      await recordEscalationLearning({ ...learningInput(), sourceArtifactId: "art_123" });

      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.payload.source_artifact_id).toBe("art_123");
    });

    it("honors SUBSTRATE_API_URL override", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      process.env.SUBSTRATE_API_URL = "https://substrate.staging.example.com";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ action_id: "act_1" }));
      globalThis.fetch = fetchMock as any;

      await recordEscalationLearning(learningInput());

      expect(fetchMock.mock.calls[0][0]).toBe("https://substrate.staging.example.com/v1/me/substrate/actions/propose");
    });

    it("still makes the network call for a bb_sk_-prefixed key (prefix is not a reliable scope signal)", async () => {
      // Verified live against the platform: a key minted with
      // substrate_access: true can come back bb_sk_-prefixed, not bb_sub_-
      // prefixed as the docs describe. The client must not reject on prefix.
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sk_actually_substrate_scoped";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ action_id: "act_1", result: { learning_id: "lrn_1" } }));
      globalThis.fetch = fetchMock as any;

      await expect(recordEscalationLearning(learningInput())).resolves.toBe("lrn_1");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("swallows a 403 for a key that isn't substrate-scoped or isn't provisioned/linked yet", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
      globalThis.fetch = fetchMock as any;

      await expect(recordEscalationLearning(learningInput())).resolves.toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("swallows a non-ok HTTP response instead of throwing", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(new Response("boom", { status: 500 }));
      globalThis.fetch = fetchMock as any;

      await expect(recordEscalationLearning(learningInput())).resolves.toBeNull();
    });

    it("swallows a network error instead of throwing", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockRejectedValueOnce(new Error("network down"));
      globalThis.fetch = fetchMock as any;

      await expect(recordEscalationLearning(learningInput())).resolves.toBeNull();
    });
  });

  describe("upsertSourceArtifact", () => {
    it("returns null when disabled", async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as any;
      const result = await upsertSourceArtifact("document", "Runbook", "doc-1");
      expect(result).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends upsert_source_artifact with external_system=baton and returns the artifact id", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(
        // Verified live: propose returns result.artifact_id, not result.source_artifact_id.
        jsonRes({ action_id: "act_1", result: { artifact_id: "art_123" } }),
      );
      globalThis.fetch = fetchMock as any;

      const result = await upsertSourceArtifact("meeting_transcript", "KT Session 1", "sess-1", {
        summary: "a summary",
      });

      expect(result).toBe("art_123");
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.butterbase.ai/v1/me/substrate/actions/propose");
      const body = JSON.parse(init.body);
      expect(body.capability).toBe("upsert_source_artifact");
      expect(body.payload.external_system).toBe("baton");
      expect(body.payload.external_id).toBe("sess-1");
      expect(body.payload.kind).toBe("meeting_transcript");
      expect(body.payload.summary).toBe("a summary");
      expect(body.idempotency_key).toBe("baton-artifact:sess-1");
    });

    it("returns null and never throws on failure", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockRejectedValueOnce(new Error("network down"));
      globalThis.fetch = fetchMock as any;

      await expect(upsertSourceArtifact("document", "Doc", "doc-1")).resolves.toBeNull();
    });
  });

  describe("searchMemory", () => {
    it("returns [] when disabled", async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as any;
      expect(await searchMemory("cdn")).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("hits GET /v1/me/substrate/memory with q and returns results array (bare array response)", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const rows = [{ id: "dec_1", kind: "decision", title: "Deprecate old CDN" }];
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes(rows));
      globalThis.fetch = fetchMock as any;

      const result = await searchMemory("cdn", { kinds: ["decisions"], limit: 10 });

      expect(result).toEqual(rows);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toContain("/v1/me/substrate/memory?");
      expect(url).toContain("q=cdn");
      expect(url).toContain("kinds=decisions");
      expect(url).toContain("limit=10");
      expect(init.headers.Authorization).toBe("Bearer bb_sub_test");
    });

    it("unwraps a { results: [...] } response shape", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ results: [{ id: "dec_2" }] }));
      globalThis.fetch = fetchMock as any;

      expect(await searchMemory("cdn")).toEqual([{ id: "dec_2" }]);
    });

    it("returns [] on a non-ok response or network error, never throws", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(new Response("boom", { status: 500 }));
      globalThis.fetch = fetchMock as any;
      expect(await searchMemory("cdn")).toEqual([]);

      fetchMock.mockRejectedValueOnce(new Error("down"));
      expect(await searchMemory("cdn")).toEqual([]);
    });

    it("backfills a missing kind field when exactly one kind was requested", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes([{ id: "learn_1", title: "No kind field on this row" }]));
      globalThis.fetch = fetchMock as any;

      const result = await searchMemory("cdn", { kinds: ["learnings"] });

      expect(result).toEqual([{ id: "learn_1", title: "No kind field on this row", kind: "learning" }]);
    });

    it("does NOT guess a kind when multiple (or zero) kinds were requested", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes([{ id: "row_1", title: "Ambiguous kind" }]));
      globalThis.fetch = fetchMock as any;

      const result = await searchMemory("cdn", { kinds: ["learnings", "decisions"] });

      expect(result).toEqual([{ id: "row_1", title: "Ambiguous kind" }]);
      expect(result[0].kind).toBeUndefined();
    });

    it("never overwrites a kind field the API did return", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes([{ id: "row_1", kind: "decision" }]));
      globalThis.fetch = fetchMock as any;

      const result = await searchMemory("cdn", { kinds: ["learnings"] });

      expect(result[0].kind).toBe("decision");
    });
  });

  describe("listMemory", () => {
    it("returns [] when disabled", async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as any;
      expect(await listMemory()).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("hits GET /v1/me/substrate/memory/list with structural filters", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes({ results: [{ id: "learn_1" }], next_before: null }));
      globalThis.fetch = fetchMock as any;

      const result = await listMemory({ kinds: ["learnings"], sourceArtifactId: "art_1", superseded: false, limit: 25 });

      // Single-kind filter → backfillKind fills in "kind: learning" since the
      // fixture response didn't include one (see the dedicated backfill tests).
      expect(result).toEqual([{ id: "learn_1", kind: "learning" }]);
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain("/v1/me/substrate/memory/list?");
      expect(url).toContain("kinds=learnings");
      expect(url).toContain("source_artifact_id=art_1");
      expect(url).toContain("superseded=false");
      expect(url).toContain("limit=25");
    });

    it("returns [] on a non-ok response or network error, never throws", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      const fetchMock = vi.fn().mockResolvedValueOnce(new Response("boom", { status: 500 }));
      globalThis.fetch = fetchMock as any;
      expect(await listMemory()).toEqual([]);

      fetchMock.mockRejectedValueOnce(new Error("down"));
      expect(await listMemory()).toEqual([]);
    });
  });

  describe("findRelevantMemory", () => {
    function searchHit(overrides: Partial<Record<string, unknown>> = {}) {
      return {
        id: "learn_1",
        kind: "learning",
        title: "CDN failover threshold",
        description: "Fail over when rebuffering exceeds 2% for 5 minutes.",
        resolution_taken: "Marcus Webb answered a Baton escalation.",
        status: null,
        ...overrides,
      };
    }

    it("returns [] when Substrate is disabled — never calls the judge", async () => {
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as any;
      const result = await findRelevantMemory("How do we handle CDN failover?");
      expect(result).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("surfaces a candidate the judge confirms as relevant", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      process.env.LLM_ADAPTER = "fake";
      globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonRes([searchHit()])) as any;
      installFakeFixtures({
        "judge-memory": [JSON.stringify({ relevant: true, reason: "Directly answers the question." })],
      });

      const result = await findRelevantMemory("How do we handle CDN failover?");

      expect(result).toEqual([
        {
          title: "CDN failover threshold",
          description: "Fail over when rebuffering exceeds 2% for 5 minutes.",
          resolutionTaken: "Marcus Webb answered a Baton escalation.",
          kind: "learning",
        },
      ]);
    });

    it("drops a candidate the judge rejects — a keyword match alone is not enough", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      process.env.LLM_ADAPTER = "fake";
      globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonRes([searchHit({ title: "Unrelated CDN vendor contract renewal" })])) as any;
      installFakeFixtures({
        "judge-memory": [JSON.stringify({ relevant: false, reason: "Only shares the word CDN, doesn't answer the question." })],
      });

      const result = await findRelevantMemory("How do we handle CDN failover?");

      expect(result).toEqual([]);
    });

    it("drops stale (superseded/reversed/expired) candidates before ever asking the judge", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      process.env.LLM_ADAPTER = "fake";
      globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonRes([searchHit({ status: "superseded" })])) as any;
      // No judge-memory fixtures installed at all — if the judge were called,
      // FakeLlmClient would throw (empty queue); findRelevantMemory swallows
      // that as "not relevant" either way, so this asserts the functional
      // contract (stale rows never surface) rather than the call count.
      installFakeFixtures({});

      const result = await findRelevantMemory("How do we handle CDN failover?");

      expect(result).toEqual([]);
    });

    it("treats a judge failure as not-relevant — refuse over hallucinate", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      process.env.LLM_ADAPTER = "fake";
      globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonRes([searchHit()])) as any;
      installFakeFixtures({ "judge-memory": [] }); // empty queue → FakeLlmClient throws

      const result = await findRelevantMemory("How do we handle CDN failover?");

      expect(result).toEqual([]);
    });

    it("caps results at maxResults even when more candidates are judged relevant", async () => {
      process.env.SUBSTRATE_BACKEND = "butterbase";
      process.env.SUBSTRATE_API_KEY = "bb_sub_test";
      process.env.LLM_ADAPTER = "fake";
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        jsonRes([
          searchHit({ id: "learn_1", title: "Hit 1" }),
          searchHit({ id: "learn_2", title: "Hit 2" }),
          searchHit({ id: "learn_3", title: "Hit 3" }),
        ]),
      ) as any;
      installFakeFixtures({
        "judge-memory": [
          JSON.stringify({ relevant: true, reason: "yes" }),
          JSON.stringify({ relevant: true, reason: "yes" }),
          JSON.stringify({ relevant: true, reason: "yes" }),
        ],
      });

      const result = await findRelevantMemory("How do we handle CDN failover?", 2);

      expect(result.length).toBe(2);
    });
  });
});
