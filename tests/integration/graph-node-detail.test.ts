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
import { GET } from "@/app/api/graph/node/[id]/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";

let adminToken: string;

beforeAll(async () => {
  adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
}, 10000);

async function callNodeApi(id: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/graph/node/${id}`, {
    headers: { cookie: `${SESSION_COOKIE}=${adminToken}` },
  });
  return GET(req, { params: Promise.resolve({ id }) });
}

describe("GET /api/graph/node/{id}", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await wipeGraph();
    await bootstrapSchema();

    // Create world
    await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
    await writeQuery("MERGE (p:Person { id: 'person-sofia', name: 'Sofia Reyes', status: 'departed' })");
    await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");
    await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'transcript.md', title: 'Sofia KT' })");

    // Marcus OWNS Forge
    await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb' })");
    await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-forge' }) MERGE (p)-[:OWNS]->(s)");

    // Create a fact with full provenance
    const emb = await embedOne("A full bitrate ladder for a two-hour title takes about nine hours end to end");
    await createFact({
      factId: "fact-1",
      text: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
      concerns: [{ label: "System", id: "system-forge" }],
      extractedFrom: { docId: "doc-1" },
      statedBy: { personId: "person-sofia" },
      embedding: emb,
      confidence: 0.95,
    });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("Fact node → provenance neighborhood has source, stated-by, concerns", async () => {
    const res = await callNodeApi("fact-1");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.kind).toBe("Fact");
    expect(data.text).toContain("nine hours");
    expect(data.sources).toBeDefined();
    expect(data.sources.length).toBeGreaterThan(0);
    expect(data.sources[0].title).toBe("Sofia KT");
    expect(data.statedBy).toBeDefined();
    expect(data.statedBy.length).toBe(1);
    expect(data.statedBy[0].name).toBe("Sofia Reyes");
    expect(data.statedBy[0].status).toBe("departed");
    expect(data.concerns).toBeDefined();
    expect(data.concerns.length).toBe(1);
    expect(data.concerns[0].name).toBe("Forge");
  });

  it("System node → its facts + owner", async () => {
    const res = await callNodeApi("system-forge");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.kind).toBe("System");
    expect(data.facts).toBeDefined();
    expect(data.facts.length).toBeGreaterThanOrEqual(1);
    expect(data.owners).toBeDefined();
    expect(data.owners.length).toBe(1);
    expect(data.owners[0].name).toBe("Marcus Webb");
  });

  it("nonexistent id → 404", async () => {
    const res = await callNodeApi("nonexistent-node");
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toContain("not found");
  });
});
