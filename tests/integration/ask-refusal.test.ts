import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
  createFact,
} from "@/lib/graph";
import { embedOne, _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { POST } from "@/app/api/ask/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";

async function seedRefusalWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (p:Person { id: 'person-jamie', name: 'Jamie Torres', status: 'active' })");
  await writeQuery("MERGE (p:Person { id: 'person-sofia', name: 'Sofia Reyes', status: 'departed' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");

  // Marcus OWNS Relay
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");

  // Some facts (not enough to answer Q3 about CDN failover)
  const emb = await embedOne("Relay is the multi-CDN routing layer");
  await createFact({
    factId: "fact-1",
    text: "Relay is the multi-CDN routing layer",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb,
  });
}

async function callAsk(token: string, text: string): Promise<{ status: number; finalFrame: any; tokens: string[] }> {
  const req = new NextRequest("http://localhost/api/ask", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      cookie: `${SESSION_COOKIE}=${token}`,
    },
    body: JSON.stringify({ text }),
  });
  const res = await POST(req);
  if (!res.body) return { status: res.status, finalFrame: null, tokens: [] };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const tokens: string[] = [];
  let finalFrame: any = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") tokens.push(event.text);
          else if (event.type === "final") finalFrame = event;
        } catch { /* skip */ }
      }
    }
  }
  return { status: res.status, finalFrame, tokens };
}

describe("ask refusal (integration)", () => {
  let jamieToken: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedRefusalWorld();
    jamieToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });

    // Install fake LLM fixtures: answerer says not answerable, route-extract returns Relay
    installFakeFixtures({
      answerer: Array.from({ length: 10 }, () =>
        JSON.stringify({ answerable: false, answer: null, citations: [], groundingScore: 0 }),
      ),
      "route-extract": Array.from({ length: 10 }, () =>
        JSON.stringify({ entities: [{ name: "Relay", kind: "System" }] }),
      ),
    });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("refused question → band refused, escalation routed to Marcus by rule 1", async () => {
    // Ask a question that should be refused (CDN failover — not in seeded facts)
    const result = await callAsk(jamieToken, "How do we handle CDN failover for Apple TV EU?");
    expect(result.status).toBe(200);
    expect(result.finalFrame).toBeDefined();
    expect(result.finalFrame.confidenceBand).toBe("refused");
    expect(result.finalFrame.escalation).toBeDefined();
    expect(result.finalFrame.escalation.routedToName).toContain("Marcus");
    expect(result.finalFrame.escalation.ruleNumber).toBe(1);
  });

  it("questions row status queued, routed_to = Marcus", async () => {
    const appdata = await getAppData();
    const rows = (appdata as any).getDb().prepare(
      "SELECT * FROM questions WHERE asker_user_id = ? AND status = 'queued' ORDER BY created_at DESC LIMIT 1",
    ).get("jamie") as any;
    expect(rows).toBeDefined();
    expect(rows.routed_to_user_id).toContain("marcus");
  });

  it("graph Question node exists with ASKED_BY + ROUTED_TO edges", async () => {
    const questionNodes = await readQuery<{ id: string; status: string }>(
      "MATCH (q:Question { status: 'queued' }) RETURN q.id AS id, q.status AS status LIMIT 1",
    );
    expect(questionNodes.length).toBeGreaterThan(0);

    const qid = questionNodes[0].id;
    const askedBy = await readQuery<{ name: string }>("MATCH (q:Question { id: $qid })-[:ASKED_BY]->(p:Person) RETURN p.name AS name", { qid });
    expect(askedBy.length).toBeGreaterThan(0);

    const routedTo = await readQuery<{ name: string }>("MATCH (q:Question { id: $qid })-[:ROUTED_TO]->(p:Person) RETURN p.name AS name", { qid });
    expect(routedTo.length).toBeGreaterThan(0);
    expect(routedTo[0].name).toContain("Marcus");
  });

  it("relatedFacts non-empty with full provenance shape", async () => {
    const result = await callAsk(jamieToken, "What is the CDN failover procedure?");
    expect(result.finalFrame.confidenceBand).toBe("refused");
    expect(result.finalFrame.relatedFacts).toBeDefined();
    expect(result.finalFrame.relatedFacts.length).toBeGreaterThan(0);
    // Each related fact should have the full provenance shape
    for (const fact of result.finalFrame.relatedFacts) {
      expect(fact.factId).toBeDefined();
      expect(fact.factText).toBeDefined();
      expect(fact.verbatimQuote).toBeDefined();
    }
  });

  it("refusal text streamed with routedToName", async () => {
    const result = await callAsk(jamieToken, "How do we switch CDNs during a live event?");
    expect(result.tokens.length).toBeGreaterThan(0);
    const fullText = result.tokens.join("");
    expect(fullText).toContain("don't have a grounded answer");
    expect(fullText).toContain("Marcus");
  });
});
