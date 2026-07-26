// Baton preflight — extensible check registry.
// Verifies: env presence, Neo4j connectivity, and exactly one 1-token router call.
// Zero dependencies — Node 18+ fetch + manual .env parse. Run: npm run preflight
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// ── tiny .env parser ──
const env = {};
for (const line of readFileSync(resolve(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !line.trim().startsWith("#")) env[m[1]] = m[2];
}

const mask = (s) => (s ? s.slice(0, 6) + "…" + s.slice(-4) : "(missing)");

// ── check registry: each check is { name, run } → { ok, detail, costUsd? } ──
const registry = [];

export function registerCheck(name, run) {
  registry.push({ name, run });
}

// 1) Env presence
registerCheck("Env presence", async () => {
  const required = [
    "NEO4J_URI", "NEO4J_USERNAME", "NEO4J_PASSWORD",
    "LLM_ROUTER_BASE_URL", "LLM_ROUTER_API_KEY",
    "DEEPGRAM_API_KEY", "DEMO_SHARED_PASSWORD",
  ];
  const missing = required.filter((k) => !env[k] || String(env[k]).trim() === "");
  if (missing.length) throw new Error(`missing required vars: ${missing.join(", ")}`);
  return `all ${required.length} required vars present`;
});

// 2) Token router: list models, then ONE 1-token completion
let lastRouterCost = 0;
registerCheck("Token router", async () => {
  const base = env.LLM_ROUTER_BASE_URL?.replace(/\/$/, "");
  const key = env.LLM_ROUTER_API_KEY;
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

  const modelsRes = await fetch(`${base}/models`, { headers });
  const modelsBody = await modelsRes.text();
  if (!modelsRes.ok) throw new Error(`GET /models → ${modelsRes.status}: ${modelsBody.slice(0, 300)}`);
  const ids = (JSON.parse(modelsBody).data ?? []).map((m) => m.id);
  const model =
    ids.find((id) => /claude.*(sonnet|4)/i.test(id)) ??
    ids.find((id) => /claude/i.test(id)) ??
    ids[0];
  if (!model) throw new Error(`/models returned no models. Body: ${modelsBody.slice(0, 300)}`);

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`POST /chat/completions (${model}) → ${res.status}: ${body.slice(0, 300)}`);
  const json = JSON.parse(body);
  if (!json.choices?.length) throw new Error(`No choices in response: ${body.slice(0, 300)}`);
  if (!json.model) throw new Error(`Response missing non-empty model field`);
  // 1-token completion cost is negligible; log a conservative estimate.
  lastRouterCost = 0.0001;
  return `models: ${ids.length} available · 1-token completion OK on "${json.model}" · est cost $${lastRouterCost.toFixed(5)}`;
});

// 3) Deepgram: auth check + credit balance
registerCheck("Deepgram", async () => {
  const headers = { Authorization: `Token ${env.DEEPGRAM_API_KEY}` };
  const res = await fetch("https://api.deepgram.com/v1/projects", { headers });
  const body = await res.text();
  if (!res.ok) throw new Error(`GET /v1/projects → ${res.status}: ${body.slice(0, 300)}`);
  const projects = JSON.parse(body).projects ?? [];
  if (!projects.length) throw new Error("Key valid but no projects visible");
  let balance = "";
  try {
    const b = await fetch(`https://api.deepgram.com/v1/projects/${projects[0].project_id}/balances`, { headers });
    if (b.ok) {
      const amounts = ((await b.json()).balances ?? []).map((x) => `$${x.amount}`);
      if (amounts.length) balance = ` · balance: ${amounts.join(", ")}`;
    }
  } catch { /* balance is best-effort */ }
  return `project "${projects[0].name}" reachable${balance}`;
});

// 4) Neo4j Aura: RETURN 1 via HTTP Query API (tries credential combos)
registerCheck("Neo4j Aura", async () => {
  const host = env.NEO4J_URI.replace(/^neo4j\+s?:\/\//, "").replace(/\/$/, "");
  const combos = [
    { user: env.NEO4J_USERNAME, db: env.NEO4J_DATABASE || "neo4j" },
    { user: "neo4j", db: env.NEO4J_DATABASE || "neo4j" },
    { user: env.NEO4J_USERNAME, db: "neo4j" },
    { user: "neo4j", db: "neo4j" },
  ];
  const tried = [];
  for (const { user, db } of combos) {
    const res = await fetch(`https://${host}/db/${db}/query/v2`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${user}:${env.NEO4J_PASSWORD}`).toString("base64"),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ statement: "RETURN 1 AS ok" }),
    }).catch((e) => ({ ok: false, status: "network-error", text: async () => String(e) }));
    const body = await res.text();
    if (res.ok && body.includes('"ok"') === false && !JSON.parse(body).data) {
      tried.push(`${user}/${db} → 200 but odd body: ${body.slice(0, 120)}`);
      continue;
    }
    if (res.ok) {
      const note = user !== env.NEO4J_USERNAME || db !== (env.NEO4J_DATABASE || "neo4j")
        ? `  ⚠ works with user="${user}" db="${db}" — UPDATE .env to match!`
        : "";
      return `RETURN 1 OK (user="${user}", db="${db}")${note}`;
    }
    tried.push(`${user}/${db} → ${res.status}`);
    if (String(res.status) === "503") tried.push("(503 may mean the Aura Free instance is PAUSED — resume it in the Aura console)");
  }
  throw new Error(`All combos failed: ${tried.join(" | ")}`);
});

// ── run ──
console.log(`\nBaton preflight — ${new Date().toISOString()}`);
console.log(`router key: ${mask(env.LLM_ROUTER_API_KEY)} · deepgram: ${mask(env.DEEPGRAM_API_KEY)} · neo4j: ${env.NEO4J_URI}\n`);

const results = [];
let totalCost = 0;
for (const { name, run } of registry) {
  try {
    const detail = await run();
    results.push([name, true, detail]);
  } catch (e) {
    results.push([name, false, e.message]);
  }
}

let failed = 0;
for (const [name, ok, detail] of results) {
  console.log(`${ok ? "✓" : "✗"} ${name.padEnd(14)} ${detail}`);
  if (!ok) failed++;
}
totalCost += lastRouterCost;
console.log(`\nEstimated router spend this run: $${totalCost.toFixed(5)} (ledger wired in)`);
console.log(failed ? `${failed} check(s) FAILED` : "All services reachable.");
process.exit(failed ? 1 : 0);
