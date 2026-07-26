import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Load .env into process.env for tests (idempotent — never overrides real env).
try {
  const envPath = resolve(process.cwd(), ".env");
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2];
    }
  }
} catch {
  // .env missing — tests that need it will fail loudly.
}

/** A complete valid env record (from .env) for config tests. */
export function validEnv(): Record<string, string | undefined> {
  return { ...process.env };
}

/** A temp SQLite path unique per call. */
export function tempSqlitePath(): string {
  return join(tmpdir(), `baton-test-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
}
