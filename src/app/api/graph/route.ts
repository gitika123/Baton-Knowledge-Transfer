import { NextRequest, NextResponse } from "next/server";
import { readQuery } from "@/lib/graph";
import { mapGraphPayload } from "@/lib/graph/payload";
import { readSession } from "@/lib/auth/request";

export const runtime = "nodejs";

/**
 * GET /api/graph — full D10 contract.
 * Filters: ?projectKey, ?sessionId, ?since (ISO timestamp)
 * Returns: { nodes: [{id, label, kind, degree, createdAt}], links: [{source, target, type}] }
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const projectKey = req.nextUrl.searchParams.get("projectKey");
  const sessionId = req.nextUrl.searchParams.get("sessionId");
  const since = req.nextUrl.searchParams.get("since");
  const limit = Math.floor(parseInt(req.nextUrl.searchParams.get("limit") ?? "500", 10));

  // Build the node query with optional filters
  let nodeWhere = "";
  const params: Record<string, unknown> = { limit };

  if (projectKey) {
    // Filter to nodes that belong to the project or are the project itself
    nodeWhere = `WHERE n:Project AND n.id = $projectKey
       OR EXISTS { MATCH (n)-[:BELONGS_TO]->(p:Project { id: $projectKey }) }
       OR EXISTS { MATCH (n)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectKey }) }
       OR EXISTS { MATCH (n)-[:CONCERNS]->(t)-[:BELONGS_TO]->(p:Project { id: $projectKey }) }
       OR EXISTS { MATCH (n)-[:STATED_BY]->() WHERE EXISTS { MATCH (n)-[:EXTRACTED_FROM]->(d:Document)-[:BELONGS_TO]->(p:Project { id: $projectKey }) } }`;
    params.projectKey = projectKey;
  }

  if (since) {
    params.since = since;
    // Add since filter on top of project filter
    if (nodeWhere) {
      nodeWhere += ` AND (n.createdAt IS NULL OR n.createdAt >= datetime($since))`;
    } else {
      nodeWhere = `WHERE n.createdAt IS NULL OR n.createdAt >= datetime($since)`;
    }
  }

  // Fetch nodes with degree
  const rawNodes = await readQuery<{
    id: string;
    name: string | null;
    text: string | null;
    filename: string | null;
    title: string | null;
    kind: string;
    degree: number;
    createdAt: string | null;
  }>(
    `MATCH (n)
     WHERE (n:Person OR n:System OR n:Fact OR n:Document OR n:Project OR n:Gap OR n:Question OR n:KTSession OR n:Memory)
     ${nodeWhere ? `AND (${nodeWhere.replace(/^WHERE\s+/, "")})` : ""}
     WITH n, labels(n)[0] AS kind
     OPTIONAL MATCH (n)-[r]-()
     WITH n, kind, count(r) AS degree
     RETURN n.id AS id, n.name AS name, n.text AS text, n.filename AS filename, n.title AS title,
            kind, degree,
            n.createdAt AS createdAt
     LIMIT toInteger($limit)`,
    params,
  );

  // If sessionId filter, further filter nodes
  let filteredNodes = rawNodes;
  if (sessionId) {
    // Fetch node IDs associated with the session (live facts EXTRACTED_FROM the
    // session directly; transcript docs RECORDED_IN the session)
    const sessionNodes = await readQuery<{ id: string }>(
      `MATCH (s:KTSession { id: $sessionId })
       OPTIONAL MATCH (s)<-[:RECORDED_IN]-(d:Document)<-[:EXTRACTED_FROM]-(f:Fact)
       OPTIONAL MATCH (s)<-[:EXTRACTED_FROM]-(lf:Fact)
       OPTIONAL MATCH (lf)-[:CONCERNS]->(e)
       OPTIONAL MATCH (lf)-[:STATED_BY]->(sp:Person)
       OPTIONAL MATCH (s)-[:GIVEN_BY]->(p:Person)
       RETURN collect(DISTINCT s.id) + collect(DISTINCT d.id) + collect(DISTINCT f.id)
            + collect(DISTINCT lf.id) + collect(DISTINCT e.id) + collect(DISTINCT sp.id)
            + collect(DISTINCT p.id) AS ids
       UNWIND ids AS id
       RETURN DISTINCT id`,
      { sessionId },
    );
    const sessionNodeIds = new Set(sessionNodes.map((n) => n.id).filter(Boolean));
    filteredNodes = rawNodes.filter((n) => sessionNodeIds.has(n.id));
  }

  // Fetch links between visible nodes
  const nodeIds = new Set(filteredNodes.map((n) => n.id));
  const rawLinks = await readQuery<{ source: string; target: string; type: string }>(
    `MATCH (a)-[r]->(b)
     WHERE (a:Person OR a:System OR a:Fact OR a:Document OR a:Project OR a:Gap OR a:Question OR a:KTSession OR a:Memory)
       AND (b:Person OR b:System OR b:Fact OR b:Document OR b:Project OR b:Gap OR b:Question OR b:KTSession OR b:Memory)
     RETURN a.id AS source, b.id AS target, type(r) AS type
     LIMIT toInteger($limit)`,
    { limit },
  );

  // Filter links to only those between visible nodes
  const visibleLinks = rawLinks.filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target));

  const payload = mapGraphPayload(
    filteredNodes.map((n) => ({
      ...n,
      name: n.name as string | null,
      text: n.text as string | null,
      filename: n.filename as string | null,
      title: n.title as string | null,
      createdAt: n.createdAt as string | null,
    })),
    visibleLinks,
  );

  return NextResponse.json(payload);
}
