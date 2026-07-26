/**
 * Neo4j schema bootstrap script.
 * Idempotent — creates all D2 constraints + vector index.
 * Run: npm run graph:bootstrap
 */
import { loadEnv } from "./_env";
loadEnv();

import { bootstrapSchema, introspectSchema, closeDriver } from "@/lib/graph";

async function main() {
  console.log("[bootstrap] starting schema bootstrap...");
  await bootstrapSchema();
  const { constraints, vectorIndex } = await introspectSchema();
  console.log(`[bootstrap] constraints (${constraints.length}):`);
  for (const c of constraints) console.log(`  ✓ ${c}`);
  if (vectorIndex) {
    console.log(`[bootstrap] vector index: ${vectorIndex.name} (dim=${vectorIndex.dim}, sim=${vectorIndex.similarity})`);
  } else {
    console.log(`[bootstrap] ⚠ vector index not found`);
  }
  await closeDriver();
  console.log("[bootstrap] done ✓");
}

main().catch((e) => {
  console.error(`[bootstrap] FAIL: ${(e as Error).message}`);
  console.error((e as Error).stack);
  process.exit(1);
});
