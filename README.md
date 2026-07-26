# 🪢 Baton

**Agentic knowledge transfer for departing engineers.** When your most senior engineer resigns with 3 weeks' notice, Baton turns their remaining time into a queryable, provenance-backed knowledge graph — and keeps answering questions long after they're gone.

🏆 Built at **HackwithBay 3.0** 

🌐 **Live demo:** [baton.butterbase.dev](https://baton.butterbase.dev)

## 😵 The problem

Knowledge transfer today is a doc dump and two rushed calls. The receiver doesn't know what to ask; the expert doesn't know what's undocumented; and three weeks later, production is on fire and the answer left the building.

## ✨ What Baton does

1. 📥 **Ingest** — KT call transcripts and legacy docs flow through a RocketRide cloud pipeline into atomic, provenance-linked facts in a Neo4j graph.
2. 🎙️ **Interview** — an agentic interviewer reads the graph, finds gaps and contradictions, and plans the next question to ask the departing expert. Every session makes the next one smarter.
3. 💬 **Ask** — receivers query in plain English. Answers come only from graph facts, with source citations and a confidence band. No support in the graph → Baton **refuses** instead of hallucinating.
4. 🚨 **Escalate** — refusals route to the person the graph says owns that knowledge (centrality-based routing). Their answer flows back in, verified by a resolution gate, and the graph grows.

## 🏗️ Architecture

```
Docs / transcripts / live meeting bot
        │
        ▼
RocketRide cloud pipeline (Archivist) ──► LLM extraction (Butterbase AI Gateway)
        │
        ▼
Neo4j Aura graph  ◄── facts + provenance + contradictions + vector index
        │
        ▼
Ask Portal / Interview Room / Dashboard (Next.js)
        │
        ├── Butterbase: Postgres app data, auth (JWKS), storage, realtime, integrations, substrate, AI meetings
        ├── RocketRide: Graph Concierge agent (chat + db_neo4j tool + memory + guardrails)
        └── Escalation loop: realtime toasts + Discord pings
```

## 🤝 Sponsor integrations (all load-bearing, none decorative)

### 🧈 Butterbase — the app's entire backend
| Feature | Where it shows up |
|---|---|
| 🗄️ **Postgres Data API** | app data (sessions, escalations, dashboard) via `src/lib/appdata/` |
| 🔐 **End-user auth** | JWT verified against Butterbase JWKS, `src/lib/auth/` |
| 📦 **Storage** | presigned upload/download for docs, `src/lib/storage/` |
| 📡 **Realtime WebSockets** | escalation toasts pushed live, `src/lib/realtime/` |
| 🧠 **AI Model Gateway** | **every single LLM call** in the app routes through it, `src/lib/llm/router.ts` |
| 🔌 **Integrations** | Discord escalation pings via the `discordbot` toolkit, `src/lib/niche/integrations.ts` |
| 🎥 **AI Meetings** | a real bot can join a live KT call, transcribe it, and feed the pipeline — see below |
| 🧩 **Substrate** | "Baton's Brain" — a cross-session memory ledger — see below |
| 🚀 **Hosting** | this whole frontend is deployed on Butterbase |

### 🕸️ Neo4j Aura — the knowledge graph *is* the product
8 node labels, provenance enforced by a standing invariant (a fact without a source is a bug), `CONTRADICTS` edges surfaced directly in answers, a 384-dim cosine vector index for retrieval, and Cypher centrality scoring for escalation routing. All writes go through `src/lib/graph/` — nothing else is allowed to touch the graph.

### 🚁 RocketRide Cloud — the two agents doing the actual work
- **Archivist** (`pipelines/archivist.pipe`) — ingest pipeline: `webhook → parse → extract (Butterbase-gateway LLM) → validated JSON`.
- **Graph Concierge** (`pipelines/concierge.pipe`) — a hosted chat agent with a read-only `db_neo4j` tool, memory, and prompt-injection/PII guardrails, so anyone can ask the Aura graph plain-English questions outside the app.

Both are built in the RocketRide VS Code extension and deployed unchanged to RocketRide Cloud — see `pipelines/README.md` for node-by-node config notes.

## 🕵️ The obscure stuff (easy to miss, worth knowing)

### 🎥 Meeting Agent — a bot that sits in on your KT calls
`src/lib/niche/meetings.ts` wraps **Butterbase AI Meetings**: a real bot can join a live meeting URL, transcribe it, and hand the transcript straight to the ingest pipeline — no manual note-taking. It's wired to a button in the Interview Room. Before it ever spawns a bot it calls the cost-estimate endpoint and requires an explicit confirm — a UI click must never silently spend money.

### 🧠 Substrate — "Baton's Brain"
`src/lib/niche/substrate.ts` uses **Butterbase Substrate**, a per-user memory + action-ledger plane, to remember resolved escalations across sessions (`record_learning` actions, searchable via full-text search). Every candidate memory hit is re-checked by a strict LLM relevance judge before it's ever surfaced to a user — full-text keyword overlap is not proof of a real answer, so Baton refuses by default on any doubt. It's entirely fire-and-forget: if Substrate is down or unconfigured, ingestion, resolution, and the `/brain` page just show nothing — never a guess, never a crash.

## 🚀 Quickstart

```bash
npm ci
cp .env.example .env       # fill in keys (see table in AGENTS.md)
npm run graph:bootstrap    # Neo4j constraints + vector index
npm run seed:reset         # seed the demo world
npm run dev
```

## 📜 Scripts

| Command | What |
|---|---|
| `npm run verify:fast` | ✅ typecheck + lint + unit tests (offline, <1 min) |
| `npm run verify` | 🔗 + live integration suite (needs `.env`) |
| `npm run test:golden` | 🏅 golden question battery vs live graph |
| `npm run rehearse` | 🎬 end-to-end demo dry run |

## 🎭 Demo world

"Marquee" — a streaming platform 27 days from its first live global title fight. Marcus Webb, the principal engineer who owns CDN routing and live-event orchestration, just resigned. Baton has 24 days to catch 11 years of knowledge — including the things the runbooks get wrong.

## 👥 Team

Built by Aldridge Fonseca, Gitika Rath, and Purva Bansod at HackwithBay 3.0.
