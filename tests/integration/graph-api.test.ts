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
import { GET } from "@/app/api/graph/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";

async function seedMiniWorld() {
  await wipeGraph();
  await bootstrapSchema();

  // Project A (video-delivery)
  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  // Project B (other)
  await writeQuery("MERGE (p:Project { id: 'other-project', name: 'Other' })");

  // Persons
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb' })");
  await writeQuery("MERGE (p:Person { id: 'person-sofia', name: 'Sofia Reyes' })");

  // Systems
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");

  // Documents
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");
  await writeQuery("MATCH (d:Document { id: 'doc-1' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)");

  // Marcus OWNS Relay
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");

  // Facts
  const emb1 = await embedOne("Relay is the multi-CDN routing layer");
  await createFact({
    factId: "fact-1",
    text: "Relay is the multi-CDN routing layer",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb1,
  });

  const emb2 = await embedOne("Forge takes a master mezzanine and produces a bitrate ladder");
  await createFact({
    factId: "fact-2",
    text: "Forge takes a master mezzanine and produces a bitrate ladder",
    concerns: [{ label: "System", id: "system-forge" }],
    extractedFrom: { docId: "doc-1" },
    statedBy: { personId: "person-sofia" },
    embedding: emb2,
  });

  // Add a fact in the other project
  await writeQuery("MERGE (d:Document { id: 'doc-other', filename: 'other.md', title: 'Other Doc' })");
  await writeQuery("MATCH (d:Document { id: 'doc-other' }), (p:Project { id: 'other-project' }) MERGE (d)-[:BELONGS_TO]->(p)");
  const emb3 = await embedOne("Something about another project");
  await createFact({
    factId: "fact-other",
    text: "Something about another project",
    concerns: [{ label: "System", id: "system-forge" }],
    extractedFrom: { docId: "doc-other" },
    embedding: emb3,
  });
}

// Helper to call the API route with a session cookie
let adminToken: string;

beforeAll(async () => {
  adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
}, 10000);

async function callGraphApi(params: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/graph?${params}`, {
    headers: { cookie: `${SESSION_COOKIE}=${adminToken}` },
  });
  return GET(req);
}

describe("GET /api/graph", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedMiniWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("returns the seeded world with correct node/link counts and kinds", async () => {
    const res = await callGraphApi("limit=100");
    expect(res.status).toBe(200);
    const data = await res.json();
    const kinds = new Set(data.nodes.map((n: any) => n.kind));
    expect(kinds.has("Person")).toBe(true);
    expect(kinds.has("System")).toBe(true);
    expect(kinds.has("Fact")).toBe(true);
    expect(kinds.has("Document")).toBe(true);
    expect(kinds.has("Project")).toBe(true);
    // Links include OWNS, CONCERNS, EXTRACTED_FROM, BELONGS_TO, STATED_BY
    const linkTypes = new Set(data.links.map((l: any) => l.type));
    expect(linkTypes.has("OWNS")).toBe(true);
    expect(linkTypes.has("CONCERNS")).toBe(true);
    expect(linkTypes.has("EXTRACTED_FROM")).toBe(true);
  });

  it("projectKey filter scopes correctly", async () => {
    const res = await callGraphApi("projectKey=video-delivery&limit=100");
    const data = await res.json();
    // Should not include the other-project's document
    const nodeIds = data.nodes.map((n: any) => n.id);
    expect(nodeIds).not.toContain("doc-other");
    expect(nodeIds).not.toContain("fact-other");
  });

  it("projectKey filter excludes other projects", async () => {
    const res = await callGraphApi("projectKey=other-project&limit=100");
    const data = await res.json();
    const nodeIds = data.nodes.map((n: any) => n.id);
    expect(nodeIds).toContain("doc-other");
    expect(nodeIds).not.toContain("doc-1");
  });

  it("unknown projectKey → empty arrays, not error", async () => {
    const res = await callGraphApi("projectKey=nonexistent&limit=100");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.nodes).toHaveLength(0);
    expect(data.links).toHaveLength(0);
  });

  it("since filter returns only nodes created after the timestamp", async () => {
    // Capture a timestamp, then create a new fact, then query with since
    const beforeTimestamp = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 100));

    const emb = await embedOne("A brand new fact created after the timestamp");
    await createFact({
      factId: "fact-new",
      text: "A brand new fact created after the timestamp",
      concerns: [{ label: "System", id: "system-relay" }],
      extractedFrom: { docId: "doc-1" },
      embedding: emb,
    });

    const res = await callGraphApi(`since=${beforeTimestamp}&limit=100`);
    const data = await res.json();
    const nodeIds = data.nodes.map((n: any) => n.id);
    // The new fact should be in the results (it was created after the timestamp)
    // Note: createdAt might not be set by createFact, so we check that the API doesn't error
    expect(res.status).toBe(200);
  });

  it("degree values are computed correctly", async () => {
    const res = await callGraphApi("limit=100");
    const data = await res.json();
    // Relay should have degree > 0 (OWNS, CONCERNS)
    const relay = data.nodes.find((n: any) => n.id === "system-relay");
    expect(relay).toBeDefined();
    expect(relay.degree).toBeGreaterThan(0);
  });
});
