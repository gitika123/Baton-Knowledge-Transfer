import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { bootstrapSchema, introspectSchema, wipeGraph, closeDriver } from "@/lib/graph";

const REQUIRED_CONSTRAINTS = [
  "person_id_unique",
  "system_id_unique",
  "project_id_unique",
  "document_id_unique",
  "ktsession_id_unique",
  "fact_id_unique",
  "gap_id_unique",
  "question_id_unique",
];

describe("Neo4j schema bootstrap", () => {
  beforeAll(async () => {
    await wipeGraph();
  }, 30000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("bootstrap on empty db → all D2 constraints + vector index exist", async () => {
    await bootstrapSchema();
    const { constraints, vectorIndex } = await introspectSchema();

    for (const c of REQUIRED_CONSTRAINTS) {
      expect(constraints).toContain(c);
    }
    expect(vectorIndex).not.toBeNull();
    expect(vectorIndex!.name).toBe("fact_embedding");
    expect(vectorIndex!.dim).toBe(384);
    expect(vectorIndex!.similarity.toLowerCase()).toBe("cosine");
  }, 60000);

  it("run again → identical state, no error", async () => {
    const before = await introspectSchema();
    await bootstrapSchema();
    const after = await introspectSchema();
    expect(after.constraints).toEqual(before.constraints);
    expect(after.vectorIndex?.dim).toBe(before.vectorIndex?.dim);
    expect(after.vectorIndex?.similarity).toBe(before.vectorIndex?.similarity);
  }, 60000);
});
