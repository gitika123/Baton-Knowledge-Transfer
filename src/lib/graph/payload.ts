/**
 * Graph payload mapper .
 * Maps Cypher results to the API shape: nodes with degree, links deduplicated.
 */

export interface GraphNodePayload {
  id: string;
  label: string;
  kind: string;
  degree: number;
  createdAt: string | null;
}

export interface GraphLinkPayload {
  source: string;
  target: string;
  type: string;
}

export interface GraphPayload {
  nodes: GraphNodePayload[];
  links: GraphLinkPayload[];
}

interface RawNode {
  id: string;
  name: string | null;
  text: string | null;
  filename: string | null;
  /** Memory nodes carry a title rather than a name/text/filename. */
  title?: string | null;
  kind: string;
  degree: number;
  createdAt: string | null;
}

interface RawLink {
  source: string;
  target: string;
  type: string;
}

/**
 * Map raw Cypher results to the API payload shape.
 * Deduplicates links (same source+target+type appears once).
 */
export function mapGraphPayload(
  rawNodes: RawNode[],
  rawLinks: RawLink[],
): GraphPayload {
  const nodes: GraphNodePayload[] = rawNodes.map((n) => ({
    id: n.id,
    label: n.name ?? n.text ?? n.filename ?? n.title ?? n.id,
    kind: n.kind,
    degree: n.degree,
    createdAt: n.createdAt,
  }));

  // Deduplicate links
  const seen = new Set<string>();
  const links: GraphLinkPayload[] = [];
  for (const l of rawLinks) {
    const key = `${l.source}|${l.target}|${l.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ source: l.source, target: l.target, type: l.type });
  }

  return { nodes, links };
}
