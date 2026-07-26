# AGENTS.md — Baton team guide (point your LLM here)

Operating guide for everyone (human or agent) working in this repo during HackwithBay 3.0.

## What this is

Baton: agentic knowledge transfer. Transcripts/docs → RocketRide pipeline → LLM extraction (Butterbase AI Gateway) → Neo4j knowledge graph with provenance → Ask Portal that answers ONLY from the graph (refuses otherwise) → escalation loop to the right human. Read `README.md` first.

## Repo map

| Path | What lives there |
|---|---|
| `src/app/` | Next.js routes + API (ask, sessions, ingest, escalations, dashboard) |
| `src/lib/graph/` | Neo4j driver, schema bootstrap, fact upserts. **ALL graph writes go through here** |
| `src/lib/ask/` | retrieval (vector + graph expansion), routing (centrality), confidence, refusal state machine |
| `src/lib/interview/` | interviewer planner: candidates → scoring → session machine |
| `src/lib/ingest/` | chunking, extraction, dedupe, gap seeding, upserts |
| `src/lib/llm/` | LLM router (Butterbase gateway), budget guard, extract helpers, fake fixtures for tests |
| `src/lib/appdata/` | app data port: Butterbase Data API backend (+ SQLite fallback) |
| `src/lib/auth/` | Butterbase end-user auth, JWT via their JWKS |
| `src/lib/realtime/` | Butterbase WebSocket client + `useTableChanges` hook |
| `src/lib/storage/` | Butterbase presigned upload/download |
| `src/lib/niche/` | Discord escalation ping, substrate decision recording |
| `pipelines/` | RocketRide `.pipe` files (Archivist, Concierge) + README with node config notes |
| `golden/` + `src/lib/golden/` | golden question battery (QA) |
| `scripts/` | probes, smokes, seeding, provisioning — run with `npx tsx scripts/<x>.ts` |
| `seed/` | demo-world seed docs |
| `tests/` | `unit/` (offline, mocked fetch) and `integration/` (live, needs `.env`) |

## Commands

- `npm run verify:fast` — typecheck + lint + unit. **Green before EVERY commit. No exceptions.**
- `npm run verify` — adds live integration suite. Needs full `.env`. Run at merge points, not every commit.
- `npm run dev` — local app on :3000.
- `npm run seed:reset` — wipe + reseed graph and app data to the demo baseline.
- `npm run test:golden` — golden battery (burns LLM credits — coordinate before running).

## Hard rules

1. **No demo-cheat code in the real pipeline.** No hardcoded Q&A, no question-text lookup tables, no fake provenance/confidence in `src/lib/ask/`, `src/lib/interview/`, or any route that isn't explicitly demo-gated. If a golden question fails, fix the pipeline, not the answer.
   - **Exception:** `NEXT_PUBLIC_DEMO_MODE=true` (off by default everywhere) switches the Interview Room and Ask portal to a fixed, turn-indexed script in `src/lib/demo/script.ts`, for stage-demo reliability only. This path is isolated, clearly labeled, never runs unless the flag is explicitly set, and never modifies the real graph/pipeline code.
2. **Secrets live in `.env` only.** Never commit, never log, never paste into chat. `.env` is gitignored — keep it that way. Get the file from Aldridge directly.
3. **Tests are load-bearing.** Never weaken/skip a test to get green. New behavior ships with a test.
4. **Graph writes only via `src/lib/graph/`.** The RocketRide `db_neo4j` node is read-only by design — don't fight it.
5. **Every LLM call goes through `src/lib/llm/router.ts`** (Butterbase gateway + budget guard). No raw fetches to model APIs.
6. **On any 429/rate limit:** note it and move on. Never sleep-and-retry in a loop.
7. Commit small and often with clear messages. Push after each completed item.

## Environment (`.env` — names only, values from Aldridge)

| Var | What |
|---|---|
| `BUTTERBASE_API_KEY` / `BUTTERBASE_APP_ID` / `BUTTERBASE_API_URL` | Butterbase service key + app |
| `NEXT_PUBLIC_BUTTERBASE_APP_ID` / `NEXT_PUBLIC_BUTTERBASE_API_URL` | client-side realtime/auth |
| `LLM_ROUTER_BASE_URL` / `LLM_ROUTER_API_KEY` / `LLM_MODEL_*` | AI gateway (OpenAI-compatible) |
| `NEO4J_URI` / `NEO4J_USERNAME` / `NEO4J_PASSWORD` | Aura instance |
| `APPDATA_BACKEND` / `AUTH_BACKEND` | `butterbase` (or `sqlite`/`local` for offline dev) |
| `ROCKETRIDE_*` | pipeline endpoints (cloud URLs land today) |
| `DISCORD_ESCALATION_CHANNEL_ID` | escalation ping target |
| `SUBSTRATE_API_KEY` / `SUBSTRATE_API_URL` | substrate ledger |

## Task board (update statuses inline as you go)

| # | Task | Owner | Status |
|---|---|---|---|
| 1 | RocketRide: deploy `archivist.pipe` + `concierge.pipe` to cloud, wire endpoint URLs into `.env`, run `scripts/pipe-archivist-test.ts` against cloud | | ☐ |
| 2 | Live smokes: realtime toast, storage upload, Discord ping (OAuth connect first), substrate propose | | ☐ |
| 3 | UI polish punch-list: click through as receiver persona, fix top offenders | | ☐ |
| 4 | Landing page: real screenshots, copy pass | | ☐ |
| 5 | Golden battery green on live graph (`npm run test:golden`) | | ☐ |
| 6 | Demo rehearsal ×2 with timer (`npm run rehearse` for data reset) | | ☐ |
| 7 | Submission: description, demo URL, repo link | | ☐ |

Blocked >30 min on a sponsor API → escalate at the sponsor booth, don't grind.
