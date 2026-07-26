/**
 * Demo-lock management for the live Neo4j graph.
 *
 * The lock is a `:DemoLock` node IN the graph itself, so it protects against
 * every machine sharing this Aura instance (integration tests check it via
 * `wipeGraph`). Use it during demo prep / rehearsal / judging.
 *
 * Usage:
 *   npx tsx scripts/demo-lock.ts on [reason]
 *   npx tsx scripts/demo-lock.ts off
 *   npx tsx scripts/demo-lock.ts status
 */
import { loadEnv } from "./_env";
loadEnv();

import { hostname } from "node:os";
import { readQuery, writeQuery, closeDriver } from "@/lib/graph";

async function main() {
  const cmd = process.argv[2] ?? "status";
  if (cmd === "on") {
    const reason = process.argv.slice(3).join(" ") || "demo prep";
    await writeQuery(
      "MERGE (l:DemoLock { id: 'demo-lock' }) SET l.setBy = $setBy, l.reason = $reason, l.at = datetime()",
      { setBy: hostname(), reason },
    );
    console.log(`[demo-lock] ON — reason: ${reason}`);
  } else if (cmd === "off") {
    await writeQuery("MATCH (l:DemoLock) DETACH DELETE l");
    console.log("[demo-lock] OFF — graph wipes allowed again");
  } else {
    const rows = await readQuery<{ setBy: string; reason: string; at: unknown }>(
      "MATCH (l:DemoLock) RETURN l.setBy AS setBy, l.reason AS reason, toString(l.at) AS at",
    );
    if (rows.length === 0) console.log("[demo-lock] not set — graph is wipeable");
    else console.log(`[demo-lock] SET by ${rows[0].setBy} at ${rows[0].at}: ${rows[0].reason}`);
  }
  await closeDriver();
}

main().catch((e) => {
  console.error(`[demo-lock] FAIL: ${(e as Error).message}`);
  process.exit(1);
});
