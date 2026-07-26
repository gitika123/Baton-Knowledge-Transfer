/**
 * Neo4j schema bootstrap .
 * Idempotent — creates all uniqueness constraints + vector index.
 * Run: npm run graph:bootstrap
 */

import { getConfig } from "@/config";
import { writeQuery, readQuery } from "./neo4j";

/** D2 uniqueness constraints — one per node label's id property. */
const CONSTRAINTS: Array<{ name: string; label: string }> = [
  { name: "person_id_unique", label: "Person" },
  { name: "system_id_unique", label: "System" },
  { name: "project_id_unique", label: "Project" },
  { name: "document_id_unique", label: "Document" },
  { name: "ktsession_id_unique", label: "KTSession" },
  { name: "fact_id_unique", label: "Fact" },
  { name: "gap_id_unique", label: "Gap" },
  { name: "question_id_unique", label: "Question" },
];

const VECTOR_INDEX_NAME = "fact_embedding";

/** Create all constraints + vector index. Idempotent. */
export async function bootstrapSchema(): Promise<void> {
  const cfg = getConfig();

  // Constraints — use IF NOT EXISTS
  for (const c of CONSTRAINTS) {
    await writeQuery(
      `CREATE CONSTRAINT ${c.name} IF NOT EXISTS FOR (n:${c.label}) REQUIRE n.id IS UNIQUE`,
    );
  }

  // Vector index — Neo4j 5.x+ syntax
  await writeQuery(
    `CREATE VECTOR INDEX ${VECTOR_INDEX_NAME} IF NOT EXISTS
     FOR (f:Fact) ON (f.embedding)
     OPTIONS {
       indexConfig: {
         \`vector.dimensions\`: ${cfg.embed.dim},
         \`vector.similarity_function\`: 'cosine'
       }
     }`,
  );
}

/** Introspect: return all constraints and indexes. */
export async function introspectSchema(): Promise<{
  constraints: string[];
  vectorIndex: { name: string; dim: number; similarity: string } | null;
}> {
  const constraintRecords = await readQuery<{ name: string; entityType: string }>(
    "SHOW CONSTRAINTS YIELD name, entityType RETURN name, entityType ORDER BY name",
  );
  const constraints = constraintRecords.map((r) => r.name);

  const indexRecords = await readQuery<{
    name: string;
    type: string;
    options: string;
  }>("SHOW INDEXES YIELD name, type, options RETURN name, type, options ORDER BY name");

  let vectorIndex: { name: string; dim: number; similarity: string } | null = null;
  for (const idx of indexRecords) {
    if (idx.name === VECTOR_INDEX_NAME) {
      const opts = typeof idx.options === "string" ? JSON.parse(idx.options) : idx.options;
      const dim = opts?.indexConfig?.[`vector.dimensions`] ?? 0;
      const sim = opts?.indexConfig?.[`vector.similarity_function`] ?? "unknown";
      vectorIndex = { name: idx.name, dim, similarity: sim };
    }
  }

  return { constraints, vectorIndex };
}

/** The standing invariant Cypher — returns fact ids that violate provenance. */
export const INVARIANT_CYPHER = `
  MATCH (f:Fact)
  WHERE NOT EXISTS { (f)-[:CONCERNS]->() }
     OR (NOT EXISTS { (f)-[:EXTRACTED_FROM]->() } AND NOT EXISTS { (f)-[:STATED_BY]->() })
  RETURN f.id AS factId
`;
