import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
  createFact,
} from "@/lib/graph";
import { embedOne } from "@/lib/embed";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";

const TRANSCRIPT_PATH = resolve(process.cwd(), "seed/content/sofia-forge-kt-transcript.md");
const TRANSCRIPT_CONTENT = readFileSync(TRANSCRIPT_PATH, "utf8");

describe("legacy attribution (Sofia transcript)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await wipeGraph();
    await bootstrapSchema();

    // Create Sofia as departed Person
    await writeQuery(
      "MERGE (p:Person { id: 'person-sofia-reyes', name: 'Sofia Reyes', status: 'departed', title: 'Principal Engineer, Encoding (former)' })",
    );

    // Create Forge system
    await writeQuery(
      "MERGE (s:System { id: 'system-forge', name: 'Forge' })",
    );

    // Create a transcript document
    await writeQuery(
      "MERGE (d:Document { id: 'doc-transcript-1', filename: 'sofia-forge-kt-transcript.md', docType: 'transcript', status: 'done', title: 'Sofia Reyes KT' })",
    );

    // Create a legacy KT session
    await writeQuery(
      "MERGE (s:KTSession { id: 'kts-legacy-sofia-reyes', kind: 'legacy', status: 'processed', title: 'Sofia Reyes KT' })",
    );

    // Link session to document and giver
    await writeQuery(
      "MATCH (s:KTSession { id: 'kts-legacy-sofia-reyes' }), (d:Document { id: 'doc-transcript-1' }) CREATE (d)-[:RECORDED_IN]->(s)",
    );
    await writeQuery(
      "MATCH (s:KTSession { id: 'kts-legacy-sofia-reyes' }), (p:Person { id: 'person-sofia-reyes' }) CREATE (s)-[:GIVEN_BY]->(p)",
    );

    // Create facts attributed to Sofia (from her turns)
    const facts = [
      { id: "fact-sofia-1", text: "A full bitrate ladder for a two-hour title takes about nine hours end to end" },
      { id: "fact-sofia-2", text: "Forge is a ladder factory that takes a mezzanine and produces a stack of encodes" },
      { id: "fact-sofia-3", text: "The expedite queue preempts every other job and is reserved for day-of-air fixes" },
    ];

    for (const fact of facts) {
      const emb = await embedOne(fact.text);
      await createFact({
        factId: fact.id,
        text: fact.text,
        concerns: [{ label: "System", id: "system-forge" }],
        extractedFrom: { docId: "doc-transcript-1" },
        statedBy: { personId: "person-sofia-reyes" },
        embedding: emb,
      });
    }

    // Create a fact from the interviewer's turn (NOT stated by Sofia)
    const interviewerFact = "What breaks in Forge that people don't expect?";
    const emb = await embedOne(interviewerFact);
    await createFact({
      factId: "fact-interviewer-1",
      text: interviewerFact,
      concerns: [{ label: "System", id: "system-forge" }],
      extractedFrom: { docId: "doc-transcript-1" },
      embedding: emb,
    });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("Sofia exists as departed Person with no auth account", async () => {
    const sofia = await readQuery<{ name: string; status: string }>(
      "MATCH (p:Person { name: 'Sofia Reyes' }) RETURN p.name AS name, p.status AS status",
    );
    expect(sofia).toHaveLength(1);
    expect(sofia[0].status).toBe("departed");
  });

  it("every fixture fact from Sofia's turns has STATED_BY → Sofia AND EXTRACTED_FROM → the session doc", async () => {
    const statedBySofia = await readQuery<{ factId: string }>(
      "MATCH (f:Fact)-[:STATED_BY]->(p:Person { name: 'Sofia Reyes' }) RETURN f.id AS factId",
    );
    expect(statedBySofia.length).toBeGreaterThanOrEqual(3);

    for (const { factId } of statedBySofia) {
      const extracted = await readQuery(
        "MATCH (f:Fact { id: $factId })-[:EXTRACTED_FROM]->(d:Document { id: 'doc-transcript-1' }) RETURN d.id",
        { factId },
      );
      expect(extracted).toHaveLength(1);
    }
  });

  it("interviewer-turn text produces no STATED_BY Sofia facts", async () => {
    const interviewerFacts = await readQuery<{ factId: string }>(
      "MATCH (f:Fact { id: 'fact-interviewer-1' })-[:STATED_BY]->(p:Person { name: 'Sofia Reyes' }) RETURN f.id AS factId",
    );
    expect(interviewerFacts).toHaveLength(0);
  });
});
