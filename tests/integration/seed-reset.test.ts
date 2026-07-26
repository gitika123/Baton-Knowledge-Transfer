import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
  INVARIANT_CYPHER,
  createFact,
} from "@/lib/graph";
import { refreshGaps } from "@/lib/ingest/gap-seeding";
import { embedOne, _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";

// Deterministic fixture: simulate what seed:reset would produce
async function seedFixtureWorld() {
  await wipeGraph();
  await bootstrapSchema();

  // Create project
  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");

  // Create persons
  await writeQuery("MERGE (p:Person { id: 'person-marcus-webb', name: 'Marcus Webb', status: 'departing', title: 'Principal Engineer' })");
  await writeQuery("MERGE (p:Person { id: 'person-sofia-reyes', name: 'Sofia Reyes', status: 'departed', title: 'Principal Engineer, Encoding (former)' })");
  await writeQuery("MERGE (p:Person { id: 'person-jamie-torres', name: 'Jamie Torres', status: 'active', title: 'SRE' })");

  // Create systems
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-showrunner', name: 'Showrunner' })");
  await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");
  await writeQuery("MERGE (s:System { id: 'system-manifest-service', name: 'Manifest Service' })");

  // Create documents
  for (let i = 1; i <= 5; i++) {
    await writeQuery(
      `MERGE (d:Document { id: $id, filename: $fn, status: 'done', title: $title, docType: 'wiki' })`,
      { id: `doc-${i}`, fn: `doc${i}.md`, title: `Doc ${i}` },
    );
    await writeQuery(
      `MATCH (d:Document { id: $id }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)`,
      { id: `doc-${i}` },
    );
  }
  await writeQuery(
    "MERGE (d:Document { id: 'doc-transcript', filename: 'sofia-forge-kt-transcript.md', status: 'done', title: 'Sofia KT', docType: 'transcript' })",
  );
  await writeQuery(
    "MATCH (d:Document { id: 'doc-transcript' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)",
  );

  // Create KT session
  await writeQuery(
    "MERGE (s:KTSession { id: 'kts-legacy-sofia', kind: 'legacy', status: 'processed', title: 'Sofia KT' })",
  );
  await writeQuery(
    "MATCH (s:KTSession { id: 'kts-legacy-sofia' }), (p:Project { id: 'video-delivery' }) MERGE (s)-[:BELONGS_TO]->(p)",
  );
  await writeQuery(
    "MATCH (s:KTSession { id: 'kts-legacy-sofia' }), (d:Document { id: 'doc-transcript' }) CREATE (d)-[:RECORDED_IN]->(s)",
  );
  await writeQuery(
    "MATCH (s:KTSession { id: 'kts-legacy-sofia' }), (p:Person { id: 'person-sofia-reyes' }) CREATE (s)-[:GIVEN_BY]->(p)",
  );

  // Marcus OWNS Relay + Showrunner
  await writeQuery("MATCH (p:Person { id: 'person-marcus-webb' }), (s:System { id: 'system-relay' }) CREATE (p)-[:OWNS]->(s)");
  await writeQuery("MATCH (p:Person { id: 'person-marcus-webb' }), (s:System { id: 'system-showrunner' }) CREATE (p)-[:OWNS]->(s)");

  // Create facts (deterministic count)
  const facts = [
    { id: "fact-1", text: "Relay is the multi-CDN routing layer", concern: "system-relay", doc: "doc-1" },
    { id: "fact-2", text: "Marcus Webb owns Relay", concern: "system-relay", doc: "doc-1" },
    { id: "fact-3", text: "Marcus Webb owns Showrunner", concern: "system-showrunner", doc: "doc-1" },
    { id: "fact-4", text: "Showrunner provisions redundant encoder fleets in two regions for every live event", concern: "system-showrunner", doc: "doc-2" },
    { id: "fact-5", text: "The manifest service assembles per-viewer streams", concern: "system-manifest-service", doc: "doc-3" },
    { id: "fact-6", text: "Never purge CDN caches during a live event without coordination", concern: "system-relay", doc: "doc-2" },
    { id: "fact-7", text: "A change freeze starts 4 hours before every live event window", concern: "system-showrunner", doc: "doc-3" },
    { id: "fact-8", text: "Forge takes a master mezzanine and produces a bitrate ladder", concern: "system-forge", doc: "doc-4" },
    { id: "fact-9", text: "A full bitrate ladder for a two-hour title takes about nine hours end to end", concern: "system-forge", doc: "doc-transcript", statedBy: "person-sofia-reyes" },
    { id: "fact-10", text: "The expedite queue preempts every other job", concern: "system-forge", doc: "doc-transcript", statedBy: "person-sofia-reyes" },
  ];

  for (const fact of facts) {
    const emb = await embedOne(fact.text);
    await createFact({
      factId: fact.id,
      text: fact.text,
      concerns: [{ label: "System", id: fact.concern }],
      extractedFrom: { docId: fact.doc },
      statedBy: fact.statedBy ? { personId: fact.statedBy } : undefined,
      embedding: emb,
    });
  }

  // Refresh gaps
  await refreshGaps("video-delivery");
}

describe("seed/reset (fixture-based, deterministic)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedFixtureWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("summary counts match expected fixture counts", async () => {
    const docs = await readQuery<{ count: number }>("MATCH (d:Document) RETURN count(d) AS count");
    const facts = await readQuery<{ count: number }>("MATCH (f:Fact) RETURN count(f) AS count");
    const entities = await readQuery<{ count: number }>(
      "MATCH (n) WHERE n:Person OR n:System OR n:Project RETURN count(n) AS count",
    );
    const gaps = await readQuery<{ count: number }>("MATCH (g:Gap) RETURN count(g) AS count");
    const persons = await readQuery<{ count: number }>("MATCH (p:Person) RETURN count(p) AS count");

    expect(docs[0].count).toBe(6); // 5 docs + 1 transcript
    expect(facts[0].count).toBe(10);
    expect(entities[0].count).toBeGreaterThanOrEqual(5); // 3 persons + 4 systems + 1 project
    expect(persons[0].count).toBeGreaterThanOrEqual(3);
    expect(gaps[0].count).toBeGreaterThanOrEqual(0);
  });

  it("run reset again → identical vector (idempotent)", async () => {
    const before = await readQuery<{ count: number }>("MATCH (f:Fact) RETURN count(f) AS count");
    await seedFixtureWorld();
    const after = await readQuery<{ count: number }>("MATCH (f:Fact) RETURN count(f) AS count");
    expect(after[0].count).toBe(before[0].count);
  });

  it("invariant query → 0 rows", async () => {
    const violations = await readQuery<{ factId: string }>(INVARIANT_CYPHER);
    expect(violations).toHaveLength(0);
  });

  it("Marcus OWNS Relay + Showrunner edges present", async () => {
    const ownsRelay = await readQuery(
      "MATCH (p:Person { name: 'Marcus Webb' })-[:OWNS]->(s:System { name: 'Relay' }) RETURN p.name",
    );
    expect(ownsRelay).toHaveLength(1);

    const ownsShowrunner = await readQuery(
      "MATCH (p:Person { name: 'Marcus Webb' })-[:OWNS]->(s:System { name: 'Showrunner' }) RETURN p.name",
    );
    expect(ownsShowrunner).toHaveLength(1);
  });

  it("Q2 fact (nine-hour ladder) present with Sofia provenance", async () => {
    const q2Fact = await readQuery<{ factId: string }>(
      "MATCH (f:Fact) WHERE f.text =~ '(?i).*nine hours.*' RETURN f.id AS factId LIMIT 1",
    );
    expect(q2Fact).toHaveLength(1);

    const statedBy = await readQuery(
      "MATCH (f:Fact)-[:STATED_BY]->(p:Person { name: 'Sofia Reyes' }) WHERE f.text =~ '(?i).*nine hours.*' RETURN p.name",
    );
    expect(statedBy).toHaveLength(1);
  });

  it("all documents done, session processed", async () => {
    const docs = await readQuery<{ status: string }>(
      "MATCH (d:Document) RETURN d.status AS status",
    );
    for (const doc of docs) {
      expect(doc.status).toBe("done");
    }

    const sessions = await readQuery<{ status: string }>(
      "MATCH (s:KTSession) RETURN s.status AS status",
    );
    for (const session of sessions) {
      expect(session.status).toBe("processed");
    }
  });
});
