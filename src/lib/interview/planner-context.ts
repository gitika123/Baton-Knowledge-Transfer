/**
 * Minimal planner context assembler .
 * Gathers graph data for the interviewer prompt:
 *   - expert's owned systems + their fact counts
 *   - top open gaps for their projects
 *   - recent conversation window (last N turns)
 *
 * Full candidate generation/scoring is; here we only read.
 * The context is a plain string injected into the D6.4 system prompt.
 */

import { readQuery } from "@/lib/graph";
import type { Profile } from "@/lib/appdata/port";

export interface OwnedSystem {
  id: string;
  name: string;
  factCount: number;
}

export interface OpenGap {
  id: string;
  kind: string;
  entityName: string;
  severity: number;
}

export interface ConversationTurn {
  speaker: "agent" | "expert";
  text: string;
}

export interface PlannerContext {
  ownedSystems: OwnedSystem[];
  openGaps: OpenGap[];
  recentTurns: ConversationTurn[];
  /** Formatted context string for the system prompt. */
  summary: string;
  /** The TARGET item for this turn (depth follow-up or top gap). */
  target: string;
  /** The candidate type for this turn. */
  candidateType: "opening" | "followup";
}

/**
 * Compute days left from a departure date (no literal hardcoding).
 */
export function computeDaysLeft(departureDate: string | null): number {
  if (!departureDate) return 0;
  const dep = new Date(departureDate);
  const now = new Date();
  return Math.max(0, Math.ceil((dep.getTime() - now.getTime()) / 86400000));
}

/**
 * Build the planner context from pre-fetched graph data (pure function).
 * This is the testable core — no Neo4j dependency.
 */
export function buildPlannerContext(
  profile: Profile,
  projectKey: string,
  recentTurns: ConversationTurn[],
  ownedSystems: OwnedSystem[],
  openGaps: OpenGap[],
): PlannerContext {
  // 1. Recent conversation window (last 10 turns)
  const windowedTurns = recentTurns.slice(-10);

  // 2. Build summary string
  const systemLines = ownedSystems.length > 0
    ? ownedSystems.map((s) => `  - ${s.name} (${s.factCount} facts captured)`).join("\n")
    : "  (no owned systems found)";
  const gapLines = openGaps.length > 0
    ? openGaps.map((g) => `  - [severity ${g.severity}] ${g.kind}: ${g.entityName}`).join("\n")
    : "  (no open gaps)";

  const conversationLines = windowedTurns.length > 0
    ? windowedTurns.map((t) => `  ${t.speaker}: ${t.text}`).join("\n")
    : "  (this is the opening — no prior conversation)";

  const summary = `KNOWLEDGE GRAPH SUMMARY for ${profile.name}:
Owned systems:
${systemLines}

Top open gaps for project ${projectKey}:
${gapLines}

Recent conversation (last ${windowedTurns.length} turns):
${conversationLines}`;

  // 3. Determine TARGET
  const isOpening = windowedTurns.length === 0;
  const candidateType: "opening" | "followup" = isOpening ? "opening" : "followup";

  let target: string;
  if (isOpening) {
    target = openGaps.length > 0
      ? `TARGET: You are starting the interview. The expert owns a system called "${openGaps[0].entityName}". Begin by asking a specific depth question about ${openGaps[0].entityName} — mention it by name in your opening question. Ask what breaks or what a new person would get wrong about ${openGaps[0].entityName}.`
      : `TARGET: You are starting the interview. The expert owns a system called "${ownedSystems[0]?.name ?? "their work"}". Begin by asking a specific depth question about ${ownedSystems[0]?.name ?? "their work"} — mention it by name. What breaks, what would a new person get wrong?`;
  } else {
    const lastExpert = [...windowedTurns].reverse().find((t) => t.speaker === "expert");
    target = lastExpert
      ? `TARGET: Ask a depth follow-up question about what the expert just said regarding "${truncate(lastExpert.text, 120)}". Probe for failure modes, edge cases, or unwritten rules.`
      : `TARGET: Ask a depth follow-up question to go deeper on the current topic.`;
  }

  return {
    ownedSystems,
    openGaps,
    recentTurns: windowedTurns,
    summary,
    target,
    candidateType,
  };
}

/**
 * Assemble planner context from the graph + appdata.
 * This is the read-only context builder; candidate generation is.
 */
export async function assemblePlannerContext(
  profile: Profile,
  projectKey: string,
  recentTurns: ConversationTurn[],
  graphPersonId: string | null,
): Promise<PlannerContext> {
  // 1. Expert's owned systems + fact counts
  let ownedSystems: OwnedSystem[] = [];
  if (graphPersonId) {
    ownedSystems = await readQuery<OwnedSystem>(
      `MATCH (p:Person { id: $pid })-[:OWNS]->(s:System)
       OPTIONAL MATCH (f:Fact)-[:CONCERNS]->(s)
       RETURN s.id AS id, s.name AS name, count(f) AS factCount
       ORDER BY factCount DESC`,
      { pid: graphPersonId },
    );
  }

  // 2. Top open gaps for the project (gaps have projectId property, not a relationship)
  const openGaps = await readQuery<OpenGap>(
    `MATCH (g:Gap { projectId: $pkey })
       RETURN g.id AS id, g.kind AS kind, g.entityName AS entityName, g.severity AS severity
       ORDER BY g.severity DESC, g.id ASC
       LIMIT 5`,
    { pkey: projectKey },
  );

  // 3. Build context via pure function
  return buildPlannerContext(profile, projectKey, recentTurns, ownedSystems, openGaps);
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + "...";
}
