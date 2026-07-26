/**
 * Fixed, turn-indexed demo script — see AGENTS.md hard rule #1 exception.
 *
 * Only ever read when `NEXT_PUBLIC_DEMO_MODE=true`. Selection is by turn
 * INDEX, never by matching the user's typed/spoken text — so what Marcus or
 * Jamie actually says on stage never matters, output is fully deterministic.
 *
 * This module has zero dependency on the live pipeline (no graph reads, no
 * LLM calls) so it can never silently leak into production behavior.
 */

export interface ScriptedInterviewTurn {
  /** What the agent asks/says at this point in the scripted KT session. */
  agentText: string;
  /** Facts the UI should show as "captured" under this turn (cosmetic only). */
  factsCaptured?: Array<{ text: string; verbatimQuote: string }>;
}

export const INTERVIEW_SCRIPT: ScriptedInterviewTurn[] = [
  {
    agentText:
      "Let's start with Relay's failover path. Walk me through what happens when the primary CDN edge fails during a live stream.",
  },
  {
    agentText:
      "Got it — logged that. Next: during a live event window, who has authority to approve an emergency config change if you're not reachable?",
    factsCaptured: [
      {
        text: "Relay fails over to the secondary CDN edge pool automatically within the configured health-check window.",
        verbatimQuote: "if the primary edge fails a health check, Relay drains it and repoints to the secondary pool",
      },
    ],
  },
  {
    agentText:
      "Understood. Last one for this session: is there a documented runbook for draining a bad CDN edge pool mid-stream, or is that still tribal knowledge?",
    factsCaptured: [
      {
        text: "The on-call SRE lead can approve emergency config changes during a live event window without Marcus.",
        verbatimQuote: "on-call SRE lead has standing approval for emergency changes during a live window",
      },
    ],
  },
];

export const INTERVIEW_SCRIPT_CLOSING =
  "That covers the open gaps I had queued for this session — thank you. I've logged these as facts with your name and today's date as provenance.";

export interface ScriptedAskCitation {
  factId: string;
  factText: string;
  verbatimQuote: string;
  author: { name: string; avatarUrl: string | null; status: string | null } | null;
  source: { kind: string; title: string | null; heldAt: string | null; uploadedAt: string | null } | null;
}

export interface ScriptedAskTurn {
  answer: string | null;
  confidence: number;
  confidenceBand: "high" | "medium" | "refused";
  citations: ScriptedAskCitation[];
  escalation?: { routedToName: string; status: string; ruleNumber: number; explanation: string };
  toolSteps: string[];
}

/**
 * 3 canned scenarios covering the full state space: grounded-high (with
 * provenance), grounded-medium, and refused-with-escalation. Cycles if more
 * than 3 questions are asked in a demo run.
 */
export const ASK_SCRIPT: ScriptedAskTurn[] = [
  {
    answer:
      "Relay automatically fails over to the secondary CDN edge pool if the primary fails a health check, within the configured window.",
    confidence: 0.91,
    confidenceBand: "high",
    toolSteps: ["Searching knowledge graph (Neo4j)", "Scoring confidence", "Grounded — no escalation needed"],
    citations: [
      {
        factId: "demo-fact-relay-failover",
        factText: "Relay fails over to the secondary CDN edge pool automatically within the configured health-check window.",
        verbatimQuote: "if the primary edge fails a health check, Relay drains it and repoints to the secondary pool",
        author: { name: "Marcus Webb", avatarUrl: null, status: "departing" },
        source: { kind: "KTSession", title: "Relay & CDN routing — deep-dive", heldAt: new Date().toISOString(), uploadedAt: null },
      },
    ],
  },
  {
    answer:
      "A full bitrate ladder for a two-hour title takes about nine hours end to end on the current encoding pipeline.",
    confidence: 0.74,
    confidenceBand: "medium",
    toolSteps: ["Searching knowledge graph (Neo4j)", "Scoring confidence", "Grounded — medium confidence"],
    citations: [
      {
        factId: "demo-fact-encode-time",
        factText: "A full bitrate ladder for a two-hour title takes about nine hours end to end.",
        verbatimQuote: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
        author: { name: "Sofia Reyes", avatarUrl: null, status: "departed" },
        source: { kind: "Document", title: "Forge pipeline overview", heldAt: null, uploadedAt: new Date().toISOString() },
      },
    ],
  },
  {
    answer: null,
    confidence: 0.31,
    confidenceBand: "refused",
    toolSteps: ["Searching knowledge graph (Neo4j)", "Scoring confidence", "Not grounded — routing to expert"],
    citations: [],
    escalation: {
      routedToName: "Marcus Webb",
      status: "queued",
      ruleNumber: 2,
      explanation: "No fact in the graph clears the confidence threshold for this question.",
    },
  },
];

export function getScriptedAskTurn(turnIndex: number): ScriptedAskTurn {
  return ASK_SCRIPT[turnIndex % ASK_SCRIPT.length];
}

export function getScriptedInterviewTurn(turnIndex: number): ScriptedInterviewTurn | null {
  return INTERVIEW_SCRIPT[turnIndex] ?? null;
}

/**
 * Session-end summary for a scripted KT session. The real
 * `computeSessionSummary` (src/lib/ingest/live-extract.ts) scans the graph
 * for Fact/Gap nodes \u2014 the scripted flow never writes those (by design, to
 * keep DEMO_MODE fully isolated from the graph), so it always returns zeros.
 * This mirrors the cosmetic `factsCaptured` already shown during the session.
 */
export function getScriptedSessionSummary(): {
  factsCaptured: Array<{ id: string; text: string; quote: string }>;
  gapsFilled: number;
  coverageDelta: number;
} {
  const factsCaptured = INTERVIEW_SCRIPT.flatMap((turn, i) =>
    (turn.factsCaptured ?? []).map((f, j) => ({
      id: `demo-summary-fact-${i}-${j}`,
      text: f.text,
      quote: f.verbatimQuote,
    })),
  );
  return {
    factsCaptured,
    gapsFilled: factsCaptured.length,
    coverageDelta: 0.08,
  };
}

/** Artificial "thinking" delay before a scripted reply appears \u2014 makes the demo feel alive, not instant. */
export const SCRIPTED_THINKING_DELAY_MS = 2500;

/**
 * Escalation weave-in phrasing for DEMO_MODE (mirrors the real pipeline's
 * TARGET template in src/app/api/sessions/[id]/{start,turns}/route.ts). The
 * asker name and question text are always real, live DB values \u2014 only the
 * delivery is scripted.
 */
export function buildEscalationWeaveText(askerName: string, questionText: string): string {
  return `By the way, ${askerName} ran into something \u2014 they asked: "${questionText}". Can you help me understand this so I can get back to them?`;
}
