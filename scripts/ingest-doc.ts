/**
 * Ingest a local document through the running app's /api/ingest route
 * (same path the UI upload uses — real pipeline, real provenance).
 *
 * Usage: npx tsx scripts/ingest-doc.ts <file.md> [projectKey]
 * Env:   INGEST_API_URL (default http://localhost:3000),
 *        DEMO_SHARED_PASSWORD (required, admin login)
 */
import { loadEnv } from "./_env";
loadEnv();

import { readFileSync } from "node:fs";
import { basename } from "node:path";

async function main() {
  const file = process.argv[2];
  const projectKey = process.argv[3] ?? "video-delivery";
  if (!file) {
    console.error("Usage: npx tsx scripts/ingest-doc.ts <file.md> [projectKey]");
    process.exit(1);
  }
  const base = process.env.INGEST_API_URL ?? "http://localhost:3000";
  const password = process.env.DEMO_SHARED_PASSWORD;
  if (!password) throw new Error("DEMO_SHARED_PASSWORD not set");

  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@marquee.demo", password }),
  });
  if (!loginRes.ok) throw new Error(`login failed: ${loginRes.status}`);
  const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0];

  const content = readFileSync(file, "utf8");
  const form = new FormData();
  form.append("file", new Blob([content], { type: "text/plain" }), basename(file));
  form.append("projectId", projectKey);

  const res = await fetch(`${base}/api/ingest`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: form,
  });
  if (!res.ok || !res.body) throw new Error(`ingest failed: ${res.status} ${await res.text().catch(() => "")}`);

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = dec.decode(value);
    for (const line of text.split("\n")) {
      if (line.startsWith("data:")) console.log(`[ingest] ${line.slice(5).trim().slice(0, 160)}`);
    }
  }
  console.log(`[ingest-doc] done: ${basename(file)}`);
}

main().catch((e) => {
  console.error(`[ingest-doc] FAIL: ${(e as Error).message}`);
  process.exit(1);
});
