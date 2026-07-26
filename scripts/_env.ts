/**
 * Tiny .env loader for tsx scripts (zero-dependency, same approach as preflight.mjs).
 * Call loadEnv() at the top of any script that needs process.env populated.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function loadEnv(path = resolve(process.cwd(), ".env")): void {
  try {
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    // .env not found — rely on existing process.env
  }
}
