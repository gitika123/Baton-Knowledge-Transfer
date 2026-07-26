/**
 * Gap heuristics .
 * Runs as D5 stage 6 (after ingest) and as planner candidate generator 3.
 *
 * Heuristics:
 *   g1: mentioned_not_elaborated — entity mentioned in 2+ facts but none elaborated
 *   g2: system_without_failure_mode — System with no facts containing failure language
 *   g3: process_without_owner — Process node with no -[:OWNS]- edge
 *   g4: risk_without_resolution — fact with risk language, no matching resolution fact
 *   g5: decision_without_rationale — Decision node with no rationale facts
 *   g6: depended_on_low_facts — System with incoming DEPENDS_ON but < N facts
 *
 * Idempotent: gaps are deleted and re-created each refresh.
 */

import { readQuery, writeQuery } from "@/lib/graph";
import { getConfig } from "@/config";
import type { Gap } from "./gap-seeding";

/**
 * Run all gap heuristics for a project.
 * Idempotent — deletes existing gaps and re-creates them.
 */
export async function runGapHeuristics(projectId: string): Promise<Gap[]> {
  const cfg = getConfig().gaps;
  const gaps: Gap[] = [];

  // Delete existing gaps for this project
  await writeQuery(
    `MATCH (g:Gap { projectId: $projectId }) DETACH DELETE g`,
    { projectId },
  );

  // g1: mentioned_not_elaborated (existing)
  const g1Candidates = await readQuery<{
    entityId: string;
    entityName: string;
    factCount: number;
  }>(
    `MATCH (e)-[:CONCERNS]-(f:Fact)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectId })
     WHERE labels(e)[0] IN ["System", "Person", "Project"]
     WITH e, count(DISTINCT f) AS factCount,
          count(DISTINCT CASE WHEN size(f.text) > 100 THEN f END) AS elaboratedCount
     WHERE factCount >= 2 AND elaboratedCount = 0
     RETURN e.id AS entityId, coalesce(e.name, e.id) AS entityName, factCount
     ORDER BY factCount DESC`,
    { projectId },
  );
  for (const c of g1Candidates) {
    gaps.push({
      id: `gap-g1-${c.entityId}`,
      kind: "mentioned_not_elaborated",
      entityId: c.entityId,
      entityName: c.entityName,
      severity: Math.min(10, c.factCount),
      projectId,
    });
  }

  // g2: system_without_failure_mode — System with no facts containing failure language
  const g2Candidates = await readQuery<{
    entityId: string;
    entityName: string;
  }>(
    `MATCH (s:System)-[:CONCERNS]-(f:Fact)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectId })
     WHERE NOT EXISTS {
       MATCH (s)-[:CONCERNS]-(ff:Fact)
       WHERE ff.text =~ '(?i).*(${cfg.failureLanguage}).*'
     }
     RETURN DISTINCT s.id AS entityId, s.name AS entityName
     ORDER BY entityName`,
    { projectId },
  );
  for (const c of g2Candidates) {
    gaps.push({
      id: `gap-g2-${c.entityId}`,
      kind: "system_without_failure_mode",
      entityId: c.entityId,
      entityName: c.entityName,
      severity: 6,
      projectId,
    });
  }

  // g3: process_without_owner — Process node with no OWNS edge
  const g3Candidates = await readQuery<{
    entityId: string;
    entityName: string;
  }>(
    `MATCH (pr:Process)
     WHERE NOT EXISTS { MATCH (p:Person)-[:OWNS]->(pr) }
     RETURN pr.id AS entityId, coalesce(pr.name, pr.id) AS entityName
     ORDER BY entityName`,
    {},
  );
  for (const c of g3Candidates) {
    gaps.push({
      id: `gap-g3-${c.entityId}`,
      kind: "process_without_owner",
      entityId: c.entityId,
      entityName: c.entityName,
      severity: 5,
      projectId,
    });
  }

  // g4: risk_without_resolution (existing)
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
    gaps.push({
      id: `gap-g4-${c.factId}`,
      kind: "risk_without_resolution",
      factId: c.factId,
      factText: c.factText,
      severity: 7,
      projectId,
    });
  }

  // g5: decision_without_rationale — Decision node with no rationale facts
  const g5Candidates = await readQuery<{
    entityId: string;
    entityName: string;
  }>(
    `MATCH (dec:Decision)
     WHERE NOT EXISTS {
       MATCH (dec)-[:CONCERNS]-(f:Fact)
       WHERE f.text =~ '(?i).*(${cfg.rationaleLanguage}).*'
     }
     RETURN dec.id AS entityId, coalesce(dec.name, dec.id) AS entityName
     ORDER BY entityName`,
    {},
  );
  for (const c of g5Candidates) {
    gaps.push({
      id: `gap-g5-${c.entityId}`,
      kind: "decision_without_rationale",
      entityId: c.entityId,
      entityName: c.entityName,
      severity: 5,
      projectId,
    });
  }

  // g6: depended_on_low_facts — System with incoming DEPENDS_ON but < N facts
  const g6Candidates = await readQuery<{
    entityId: string;
    entityName: string;
    factCount: number;
  }>(
    `MATCH (s:System)<-[:DEPENDS_ON]-(other:System)
     OPTIONAL MATCH (s)-[:CONCERNS]-(f:Fact)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectId })
     WITH s, count(DISTINCT f) AS factCount
     WHERE factCount < $threshold
     RETURN s.id AS entityId, s.name AS entityName, factCount
     ORDER BY factCount ASC`,
    { projectId, threshold: cfg.factThreshold },
  );
  for (const c of g6Candidates) {
    gaps.push({
      id: `gap-g6-${c.entityId}`,
      kind: "depended_on_low_facts",
      entityId: c.entityId,
      entityName: c.entityName,
      severity: 6,
      projectId,
    });
  }

  // Persist all gaps to the graph
  for (const gap of gaps) {
    if (gap.kind === "risk_without_resolution" && gap.factId) {
      await writeQuery(
        `CREATE (g:Gap { id: $id, kind: $kind, factId: $factId, factText: $factText,
                         severity: $severity, projectId: $projectId })
         WITH g
         MATCH (f:Fact { id: $factId })
         MERGE (g)-[:ABOUT]->(f)`,
        { id: gap.id, kind: gap.kind, factId: gap.factId, factText: gap.factText, severity: gap.severity, projectId },
      );
    } else {
      await writeQuery(
        `CREATE (g:Gap { id: $id, kind: $kind, entityId: $entityId, entityName: $entityName,
                         severity: $severity, projectId: $projectId })`,
        { id: gap.id, kind: gap.kind, entityId: gap.entityId, entityName: gap.entityName, severity: gap.severity, projectId },
      );
    }
  }

  // Sort by severity descending for deterministic ordering
  gaps.sort((a, b) => b.severity - a.severity);
  return gaps;
}
