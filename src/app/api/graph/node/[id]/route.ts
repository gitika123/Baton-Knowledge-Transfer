import { NextRequest, NextResponse } from "next/server";
import { readQuery } from "@/lib/graph";
import { readSession } from "@/lib/auth/request";

export const runtime = "nodejs";

/**
 * GET /api/graph/node/{id} — node properties + provenance neighborhood.
 * For Fact: EXTRACTED_FROM sources, STATED_BY person, CONCERNS targets.
 * For other kinds: their fact list + owners.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  // Fetch the node itself
  const nodes = await readQuery<{
    id: string;
    name: string | null;
    text: string | null;
    filename: string | null;
    title: string | null;
    kind: string;
    status: string | null;
    confidence: number | null;
    createdAt: string | null;
  }>(
    `MATCH (n { id: $id })
     RETURN n.id AS id, n.name AS name, n.text AS text, n.filename AS filename, n.title AS title,
            labels(n)[0] AS kind, n.status AS status, n.confidence AS confidence,
            n.createdAt AS createdAt`,
    { id },
  );

  if (nodes.length === 0) {
    return NextResponse.json({ error: "node not found" }, { status: 404 });
  }

  const node = nodes[0];
  const kind = node.kind;

  const result: Record<string, unknown> = {
    id: node.id,
    label: node.name ?? node.text ?? node.filename ?? node.title ?? node.id,
    kind,
    status: node.status,
    confidence: node.confidence,
    text: node.text,
    createdAt: node.createdAt,
  };

  if (kind === "Fact") {
    // Provenance: EXTRACTED_FROM sources, STATED_BY person, CONCERNS targets
    const sources = await readQuery<{
      id: string;
      title: string | null;
      filename: string | null;
      kind: string;
      heldAt: string | null;
    }>(
      `MATCH (f:Fact { id: $id })-[:EXTRACTED_FROM]->(d)
       RETURN d.id AS id, d.title AS title, d.filename AS filename,
              labels(d)[0] AS kind, d.heldAt AS heldAt`,
      { id },
    );
    result.sources = sources;

    const statedBy = await readQuery<{ id: string; name: string; status: string | null }>(
      `MATCH (f:Fact { id: $id })-[:STATED_BY]->(p:Person)
       RETURN p.id AS id, p.name AS name, p.status AS status`,
      { id },
    );
    result.statedBy = statedBy;

    const concerns = await readQuery<{ id: string; name: string; kind: string }>(
      `MATCH (f:Fact { id: $id })-[:CONCERNS]->(t)
       RETURN t.id AS id, t.name AS name, labels(t)[0] AS kind`,
      { id },
    );
    result.concerns = concerns;
  } else if (kind === "System" || kind === "Person") {
    // Facts + owners
    const facts = await readQuery<{ id: string; text: string; confidence: number | null }>(
      `MATCH (f:Fact)-[:CONCERNS]->(n { id: $id })
       RETURN f.id AS id, f.text AS text, f.confidence AS confidence
       LIMIT 50`,
      { id },
    );
    result.facts = facts;

    if (kind === "System") {
      const owners = await readQuery<{ id: string; name: string }>(
        `MATCH (p:Person)-[:OWNS]->(s:System { id: $id })
         RETURN p.id AS id, p.name AS name`,
        { id },
      );
      result.owners = owners;
    }
  } else if (kind === "Memory") {
    // Institutional memory preserved via Baton's Brain (Butterbase Substrate)
    // — the Question it closed, and the Person who supplied the answer.
    const resolves = await readQuery<{ id: string; text: string }>(
      `MATCH (m:Memory { id: $id })-[:RESOLVES]->(q:Question)
       RETURN q.id AS id, q.text AS text`,
      { id },
    );
    result.resolvesQuestion = resolves[0] ?? null;

    const recordedBy = await readQuery<{ id: string; name: string }>(
      `MATCH (m:Memory { id: $id })-[:RECORDED_BY]->(p:Person)
       RETURN p.id AS id, p.name AS name`,
      { id },
    );
    result.recordedBy = recordedBy[0] ?? null;
  }

  return NextResponse.json(result);
}
