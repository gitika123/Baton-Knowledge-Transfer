/**
 * Routing algorithm .
 * Ordered Cypher lookups, first non-empty wins:
 * 1. Entity owner — extract question entities → OWNS match with status IN ['active','departing']
 * 2. Recent session giver for the concerned project
 * 3. Dominant stater (most facts stated) for concerned entities
 * 4. Triage → admin
 *
 * Departed persons are NEVER routing targets.
 */

import { readQuery } from "@/lib/graph";
import { getLlmClient } from "@/lib/llm";
import { z } from "zod";

export interface RoutingResult {
  routedToUserId: string | null;
  routedToName: string | null;
  ruleNumber: number; // 1=owner, 2=giver, 3=stater, 4=triage
  matchedEntity: string | null;
  explanation: string;
}

const RouteExtractSchema = z.object({
  entities: z.array(
    z.object({
      name: z.string(),
      kind: z.string(),
    }),
  ),
});

interface ExtractedEntity {
  name: string;
  kind: string;
}

/**
 * Extract entities from the question using the route-extract LLM tag.
 */
export async function extractQuestionEntities(question: string): Promise<ExtractedEntity[]> {
  const llm = getLlmClient();
  try {
    const result = await llm.extractJson({
      system: "Extract system and person names from the question. Return JSON: { entities: [{name, kind}] } where kind is 'System' or 'Person'.",
      user: question,
      schema: RouteExtractSchema as unknown as import("zod").ZodSchema<unknown>,
      tag: "route-extract",
      maxTokens: 512,
    });
    return (result.data as unknown as { entities: ExtractedEntity[] }).entities;
  } catch {
    return [];
  }
}

/**
 * Resolve routing for a question.
 * Executes the D8.1 algorithm against the live graph.
 *
 * @param question The question text
 * @param projectKey The project key for session-giver lookup
 * @param retrievedEntities Optional: entities derived from retrieved facts' CONCERNS.
 *   Used when the question text doesn't explicitly name a system but the retrieved
 *   facts concern a specific system.
 */
export async function resolveRouting(
  question: string,
  projectKey: string = "video-delivery",
  retrievedEntities?: Array<{ id: string; name: string; kind: string }>,
): Promise<RoutingResult> {
  const extractedEntities = await extractQuestionEntities(question);

  // Merge extracted entities with retrieved-fact-derived entities (dedup by name)
  const entityMap = new Map<string, ExtractedEntity>();
  for (const e of extractedEntities) {
    entityMap.set(e.name.toLowerCase(), e);
  }
  if (retrievedEntities) {
    for (const e of retrievedEntities) {
      const key = e.name.toLowerCase();
      if (!entityMap.has(key)) {
        entityMap.set(key, { name: e.name, kind: e.kind });
      }
    }
  }
  const entities = Array.from(entityMap.values());

  // Rule 1: Entity owner — OWNS match with status IN ['active','departing']
  if (entities.length > 0) {
    for (const entity of entities) {
      const normName = entity.name.toLowerCase().replace(/\s+/g, " ").trim();
      const entityId = `${entity.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;

      const owners = await readQuery<{ userId: string; name: string }>(
        `MATCH (p:Person)-[:OWNS]->(e { id: $entityId })
         WHERE p.status IS NULL OR p.status IN ['active', 'departing']
         RETURN p.id AS userId, p.name AS name
         LIMIT 1`,
        { entityId },
      );

      if (owners.length > 0) {
        return {
          routedToUserId: owners[0].userId,
          routedToName: owners[0].name,
          ruleNumber: 1,
          matchedEntity: entity.name,
          explanation: `Routed to ${owners[0].name} because they own ${entity.name}.`,
        };
      }

      // Also try matching by name (not just ID)
      const ownersByName = await readQuery<{ userId: string; name: string }>(
        `MATCH (p:Person)-[:OWNS]->(e)
         WHERE (e.name = $entityName OR toLower(e.name) = toLower($entityName))
           AND (p.status IS NULL OR p.status IN ['active', 'departing'])
         RETURN p.id AS userId, p.name AS name
         LIMIT 1`,
        { entityName: entity.name },
      );

      if (ownersByName.length > 0) {
        return {
          routedToUserId: ownersByName[0].userId,
          routedToName: ownersByName[0].name,
          ruleNumber: 1,
          matchedEntity: entity.name,
          explanation: `Routed to ${ownersByName[0].name} because they own ${entity.name}.`,
        };
      }
    }
  }

  // Rule 2: Recent session giver for the concerned project
  const givers = await readQuery<{ userId: string; name: string }>(
    `MATCH (s:KTSession)-[:BELONGS_TO]->(p:Project { id: $projectKey })
     MATCH (s)-[:GIVEN_BY]->(person:Person)
     WHERE person.status IS NULL OR person.status IN ['active', 'departing']
     WITH person, s
     ORDER BY s.heldAt DESC
     RETURN person.id AS userId, person.name AS name
     LIMIT 1`,
    { projectKey },
  );

  if (givers.length > 0) {
    return {
      routedToUserId: givers[0].userId,
      routedToName: givers[0].name,
      ruleNumber: 2,
      matchedEntity: null,
      explanation: `Routed to ${givers[0].name} as the most recent knowledge-transfer session giver for this project.`,
    };
  }

  // Rule 3: Dominant stater (most facts stated) for concerned entities
  if (entities.length > 0) {
    for (const entity of entities) {
      const normName = entity.name.toLowerCase().replace(/\s+/g, " ").trim();
      const entityId = `${entity.kind.toLowerCase()}-${normName.replace(/\s+/g, "-")}`;

      const staters = await readQuery<{ userId: string; name: string; factCount: number }>(
        `MATCH (f:Fact)-[:STATED_BY]->(p:Person)
         MATCH (f)-[:CONCERNS]->(e { id: $entityId })
         WHERE p.status IS NULL OR p.status IN ['active', 'departing']
         WITH p, count(f) AS factCount
         ORDER BY factCount DESC
         RETURN p.id AS userId, p.name AS name, factCount
         LIMIT 1`,
        { entityId },
      );

      if (staters.length > 0) {
        return {
          routedToUserId: staters[0].userId,
          routedToName: staters[0].name,
          ruleNumber: 3,
          matchedEntity: entity.name,
          explanation: `Routed to ${staters[0].name} as the dominant contributor for ${entity.name}.`,
        };
      }
    }
  }

  // Rule 4: Triage → admin
  return {
    routedToUserId: null,
    routedToName: "Admin (triage)",
    ruleNumber: 4,
    matchedEntity: null,
    explanation: `Routed to triage — no owner, session giver, or dominant stater found.`,
  };
}

/**
 * Pure function: resolve routing from pre-fetched query results.
 * Used for unit testing the routing logic without a live graph.
 */
export function resolveRoutingFromFixtures(
  entities: ExtractedEntity[],
  ownerResults: Array<{ entityName: string; userId: string; name: string }>,
  giverResults: Array<{ userId: string; name: string }>,
  staterResults: Array<{ entityName: string; userId: string; name: string; factCount: number }>,
): RoutingResult {
  // Rule 1: Entity owner
  for (const entity of entities) {
    const owner = ownerResults.find((o) => o.entityName === entity.name);
    if (owner) {
      return {
        routedToUserId: owner.userId,
        routedToName: owner.name,
        ruleNumber: 1,
        matchedEntity: entity.name,
        explanation: `Routed to ${owner.name} because they own ${entity.name}.`,
      };
    }
  }

  // Rule 2: Recent session giver
  if (giverResults.length > 0) {
    return {
      routedToUserId: giverResults[0].userId,
      routedToName: giverResults[0].name,
      ruleNumber: 2,
      matchedEntity: null,
      explanation: `Routed to ${giverResults[0].name} as the most recent knowledge-transfer session giver for this project.`,
    };
  }

  // Rule 3: Dominant stater
  for (const entity of entities) {
    const stater = staterResults.find((s) => s.entityName === entity.name);
    if (stater) {
      return {
        routedToUserId: stater.userId,
        routedToName: stater.name,
        ruleNumber: 3,
        matchedEntity: entity.name,
        explanation: `Routed to ${stater.name} as the dominant contributor for ${entity.name}.`,
      };
    }
  }

  // Rule 4: Triage
  return {
    routedToUserId: null,
    routedToName: "Admin (triage)",
    ruleNumber: 4,
    matchedEntity: null,
    explanation: `Routed to triage — no owner, session giver, or dominant stater found.`,
  };
}
