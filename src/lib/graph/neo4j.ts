/**
 * Neo4j driver singleton + query helpers .
 * Uses neo4j-driver. readQuery/writeQuery/writeTx helpers with retry-once
 * on transient errors. Clean shutdown hook.
 */

import { getConfig } from "@/config";
import neo4j from "neo4j-driver";

type Driver = import("neo4j-driver").Driver;
type Session = import("neo4j-driver").Session;
type QueryResult = import("neo4j-driver").QueryResult;
type ManagedTransaction = import("neo4j-driver").ManagedTransaction;

let _driver: Driver | null = null;

/** Transient error detection — ServiceUnavailable, transient errors, etc. */
function isTransient(error: unknown): boolean {
  const msg = (error as Error)?.message?.toLowerCase() ?? "";
  return (
    msg.includes("serviceunavailable") ||
    msg.includes("connection") ||
    msg.includes("timeout") ||
    msg.includes("broken") ||
    msg.includes("econnreset") ||
    msg.includes("transient")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Get or create the driver singleton. */
export function getDriver(): Driver {
  if (_driver) return _driver;
  const cfg = getConfig();
  // Dynamic import — neo4j-driver works in both CJS and ESM
  _driver = neo4j.driver(cfg.neo4j.uri, neo4j.auth.basic(cfg.neo4j.username, cfg.neo4j.password), {
    disableLosslessIntegers: true,
  });
  // Clean shutdown hook
  process.on("SIGTERM", () => void closeDriver());
  process.on("SIGINT", () => void closeDriver());
  return _driver;
}

/** Close the driver (for clean shutdown / tests). */
export async function closeDriver(): Promise<void> {
  if (_driver) {
    await _driver.close();
    _driver = null;
  }
}

/** Test-only: reset the driver singleton. */
export function _resetDriver(): void {
  _driver = null;
}

/** Run a read query, returning records. */
export async function readQuery<T = Record<string, any>>(
  cypher: string,
  params: Record<string, any> = {},
): Promise<T[]> {
  const driver = getDriver();
  const session = driver.session();
  try {
    const result = await runWithRetry(session, cypher, params, false);
    return result.records.map((r) => r.toObject() as T);
  } finally {
    await session.close();
  }
}

/** Run a write query, returning records. */
export async function writeQuery<T = Record<string, any>>(
  cypher: string,
  params: Record<string, any> = {},
): Promise<T[]> {
  const driver = getDriver();
  const session = driver.session();
  try {
    const result = await runWithRetry(session, cypher, params, true);
    return result.records.map((r) => r.toObject() as T);
  } finally {
    await session.close();
  }
}

/** Run a write transaction with a callback (for multi-statement atomicity). */
export async function writeTx<T = any>(
  fn: (tx: ManagedTransaction) => Promise<T>,
): Promise<T> {
  const driver = getDriver();
  const session = driver.session();
  try {
    return await session.executeWrite(fn);
  } finally {
    await session.close();
  }
}

async function runWithRetry(
  session: Session,
  cypher: string,
  params: Record<string, any>,
  isWrite: boolean,
): Promise<QueryResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (isWrite) {
        return await session.executeWrite((tx) => tx.run(cypher, params));
      }
      return await session.executeRead((tx) => tx.run(cypher, params));
    } catch (e) {
      if (isTransient(e) && attempt === 0) {
        await sleep(500);
        continue;
      }
      throw e;
    }
  }
  throw new Error("unreachable");
}

/**
 * Wipe the entire graph (for integration tests).
 *
 * Refuses when a `:DemoLock` node is present, so a teammate's test run cannot
 * trample the live demo graph. `npm run seed:reset` sets DEMO_LOCK_OVERRIDE
 * in-process (it restores the demo world); anything else must coordinate.
 */
export async function wipeGraph(): Promise<void> {
  if (process.env.DEMO_LOCK_OVERRIDE !== "1") {
    const lock = await readQuery<{ setBy: string | null; reason: string | null }>(
      "MATCH (l:DemoLock) RETURN l.setBy AS setBy, l.reason AS reason LIMIT 1",
    );
    if (lock.length > 0) {
      throw new Error(
        `wipeGraph refused: this graph is demo-locked (set by ${lock[0].setBy ?? "team"}: ${lock[0].reason ?? "demo prep"}). ` +
          "Integration tests would destroy the live demo world. If you REALLY need this, coordinate with the team, " +
          "run with DEMO_LOCK_OVERRIDE=1, and run `npm run seed:reset` afterwards.",
      );
    }
  }
  await writeQuery("MATCH (n) DETACH DELETE n");
}
