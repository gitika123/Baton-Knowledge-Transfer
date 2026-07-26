/**
 * Gap seeding .
 * Heuristics g1 (mentioned-not-elaborated) and g4 (risk/caution without resolution).
 * After each document completes, refresh Gap nodes for the project.
 */

import { readQuery, writeQuery, writeTx } from "@/lib/graph";

export interface Gap {
  id: string;
  kind: "mentioned_not_elaborated" | "risk_without_resolution" | "system_without_failure_mode" | "process_without_owner" | "decision_without_rationale" | "depended_on_low_facts";
  entityId?: string;
  entityName?: string;
  factId?: string;
  factText?: string;
  severity: number;
  projectId: string;
}

/**
 * Refresh gaps for a project. Idempotent — re-running doesn't duplicate Gap nodes.
 * Gaps are deleted and re-computed each refresh to ensure determinism.
 */
export async function refreshGaps(projectId: string): Promise<Gap[]> {
  // Delete existing gaps for this project
  await writeQuery(
    `MATCH (g:Gap { projectId: $projectId }) DETACH DELETE g`,
    { projectId },
  );

  const gaps: Gap[] = [];

  // g1: entities mentioned in >N facts but owning no elaborating facts
  // "Elaborating" = the entity is the primary CONCERNS target of a fact that
  // is not just a mention. We use a threshold of N=2: if an entity is
  // mentioned in 2+ facts but none of those facts have text > 100 chars
  // (i.e., just name-drops, not explanations), it's a gap.
  const g1Candidates = await readQuery<{
    entityId: string;
    entityName: string;
    factCount: number;
    elaboratedCount: number;
  }>(
    `MATCH (e)-[:CONCERNS]-(f:Fact)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectId })
     WHERE labels(e)[0] IN ["System", "Person", "Project"]
     WITH e, count(DISTINCT f) AS factCount,
          count(DISTINCT CASE WHEN size(f.text) > 100 THEN f END) AS elaboratedCount
     WHERE factCount >= 2 AND elaboratedCount = 0
     RETURN e.id AS entityId, coalesce(e.name, e.id) AS entityName,
            factCount, elaboratedCount
     ORDER BY factCount DESC`,
    { projectId },
  );

  for (const c of g1Candidates) {
    const gapId = `gap-g1-${c.entityId}`;
    const severity = Math.min(10, c.factCount);
    gaps.push({
      id: gapId,
      kind: "mentioned_not_elaborated",
      entityId: c.entityId,
      entityName: c.entityName,
      severity,
      projectId,
    });
    await writeQuery(
      `CREATE (g:Gap { id: $id, kind: $kind, entityId: $entityId, entityName: $entityName,
                       severity: $severity, projectId: $projectId })`,
      { id: gapId, kind: "mentioned_not_elaborated", entityId: c.entityId, entityName: c.entityName, severity, projectId },
    );
  }

  // g4: facts matching risk/caution language with no linked resolution
  // "Resolution" = a fact that references the same entity and contains
  // resolution language (fixed, resolved, mitigated, patched, addressed).
  const g4Candidates = await readQuery<{
    factId: string;
    factText: string;
  }>(
    `MATCH (f:Fact)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectId })
     WHERE f.text =~ '(?i).*(risk|caution|warning|dangerous|careful|never|must not|do not|critical).*'
       AND NOT EXISTS {
       MATCH (f)-[:CONCERNS]->(e)<-[:CONCERNS]-(other:Fact)
       WHERE other.text =~ '(?i).*(fixed|resolved|mitigated|patched|addressed|solved).*'
     }
     RETURN f.id AS factId, f.text AS factText
     LIMIT 20`,
    { projectId },
  );

  for (const c of g4Candidates) {
    const gapId = `gap-g4-${c.factId}`;
    const severity = 7; // Risk gaps are high-severity by default
    gaps.push({
      id: gapId,
      kind: "risk_without_resolution",
      factId: c.factId,
      factText: c.factText,
      severity,
      projectId,
    });
    await writeQuery(
      `CREATE (g:Gap { id: $id, kind: $kind, factId: $factId, factText: $factText,
                       severity: $severity, projectId: $projectId })
       WITH g
       MATCH (f:Fact { id: $factId })
       MERGE (g)-[:ABOUT]->(f)`,
      { id: gapId, kind: "risk_without_resolution", factId: c.factId, factText: c.factText, severity, projectId },
    );
  }

  // Sort by severity descending for deterministic ordering
  gaps.sort((a, b) => b.severity - a.severity);
  return gaps;
}
