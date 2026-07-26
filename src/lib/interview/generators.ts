/**
 * Candidate generators .
 * Four generators, each a named Cypher query against the live graph:
 *   (1) queued escalations ROUTED_TO this expert
 *   (2) unresolved CONTRADICTS pairs touching the expert's projects
 *   (3) open Gap nodes
 *   (4) depth follow-ups from the last utterance (planner-prompt-generated)
 */

import { readQuery } from "@/lib/graph";
import { embedOne } from "@/lib/embed";
import type { Candidate } from "./candidates";

/**
 * Generator 1: Queued escalations routed to this expert.
 * Returns candidates with type "escalation".
 */
export async function generateEscalationCandidates(
  giverUserId: string,
  order: number,
): Promise<Candidate[]> {
  // From appdata: questions with status 'queued' routed to this user
  // We need to query appdata for this — but generators are graph-only.
  // The escalation candidates are passed in from the caller (turn route)
  // which has access to appdata. This generator is a no-op here; the
  // caller assembles them from appdata.
  return [];
}

/**
 * Generator 2: Unresolved CONTRADICTS pairs touching the expert's projects.
 * Returns candidates with type "contradiction".
 */
export async function generateContradictionCandidates(
  graphPersonId: string | null,
  projectKey: string,
  order: number,
): Promise<Candidate[]> {
  if (!graphPersonId) return [];

  // Find CONTRADICTS pairs where one fact concerns a system the expert owns
  // and the contradiction hasn't been resolved (no RESOLVES edge)
  const pairs = await readQuery<{
    factAId: string;
    factAText: string;
    factBId: string;
    factBText: string;
  }>(
    `MATCH (fa:Fact)-[:CONTRADICTS]->(fb:Fact)
     WHERE EXISTS {
       MATCH (fa)-[:CONCERNS]->(s:System)<-[:OWNS]-(p:Person { id: $pid })
     }
     AND (fa.status IS NULL OR fa.status <> 'flagged')
     AND (fb.status IS NULL OR fb.status <> 'flagged')
     AND NOT EXISTS {
       MATCH (res:Fact)-[:RESOLVES]->(fa)
     }
     AND NOT EXISTS {
       MATCH (res:Fact)-[:RESOLVES]->(fb)
     }
     RETURN fa.id AS factAId, fa.text AS factAText,
            fb.id AS factBId, fb.text AS factBText
     LIMIT 10`,
    { pid: graphPersonId },
  );

  const candidates: Candidate[] = [];
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    const text = `Contradiction detected: "${pair.factAText}" contradicts "${pair.factBText}". Which is correct?`;
    const embedding = await embedOne(text);
    candidates.push({
      id: `cand-contra-${pair.factAId}-${pair.factBId}`,
      type: "contradiction",
      text,
      embedding,
      order: order + i,
      contradictionSourceText: pair.factBText,
      contradictionFactId: pair.factBId,
    });
  }
  return candidates;
}

/**
 * Generator 3: Open Gap nodes for the project.
 * Returns candidates with type "gap".
 */
export async function generateGapCandidates(
  projectKey: string,
  order: number,
): Promise<Candidate[]> {
  const gaps = await readQuery<{
    id: string;
    kind: string;
    entityName: string;
    severity: number;
  }>(
    `MATCH (g:Gap { projectId: $pkey })
     WHERE g.status IS NULL OR g.status <> 'filled'
     RETURN g.id AS id, g.kind AS kind, g.entityName AS entityName, g.severity AS severity
     ORDER BY g.severity DESC, g.id ASC
     LIMIT 10`,
    { pkey: projectKey },
  );

  const candidates: Candidate[] = [];
  for (let i = 0; i < gaps.length; i++) {
    const gap = gaps[i];
    const text = `Ask about ${gap.entityName} — ${gap.kind} gap (severity ${gap.severity})`;
    const embedding = await embedOne(text);
    candidates.push({
      id: `cand-gap-${gap.id}`,
      type: "gap",
      text,
      embedding,
      order: order + i,
      gapId: gap.id,
    });
  }
  return candidates;
}

/**
 * Generator 4: Depth follow-up from the last utterance.
 * Returns a single candidate with type "followup".
 */
export async function generateFollowupCandidate(
  lastUtterance: string | null,
  order: number,
): Promise<Candidate | null> {
  if (!lastUtterance) return null;
  const text = `Depth follow-up: probe what the expert just said about "${lastUtterance.slice(0, 120)}"`;
  const embedding = await embedOne(text);
  return {
    id: `cand-followup-${Date.now()}`,
    type: "followup",
    text,
    embedding,
    order,
  };
}

/**
 * Assemble all candidates from the four generators.
 * The escalation candidates are passed in from the caller (which has appdata access).
 */
export async function generateAllCandidates(
  graphPersonId: string | null,
  projectKey: string,
  lastUtterance: string | null,
  escalationCandidates: Candidate[],
): Promise<Candidate[]> {
  let order = 0;
  const all: Candidate[] = [];

  // 1. Escalations (from caller)
  for (const c of escalationCandidates) {
    c.order = order++;
    all.push(c);
  }

  // 2. Contradictions
  const contradictions = await generateContradictionCandidates(graphPersonId, projectKey, order);
  order += contradictions.length;
  all.push(...contradictions);

  // 3. Gaps
  const gaps = await generateGapCandidates(projectKey, order);
  order += gaps.length;
  all.push(...gaps);

  // 4. Follow-up
  const followup = await generateFollowupCandidate(lastUtterance, order);
  if (followup) all.push(followup);

  return all;
}
