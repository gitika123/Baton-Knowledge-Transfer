import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { searchMemory, listMemory, type MemoryRow } from "@/lib/niche/substrate";

export const runtime = "nodejs";

const VALID_KINDS = ["decisions", "commitments", "learnings", "source_artifacts"] as const;
type Kind = (typeof VALID_KINDS)[number];

/**
 * GET /api/brain — "Baton's Brain": browse Butterbase Substrate institutional
 * memory (decisions/commitments/learnings) recorded across every KT session
 * and escalation resolution.
 *
 * Query params: q (search text, optional), kinds (comma-separated, optional).
 * With q → full-text search; without → chronological browse. Always
 * returns [] (never an error) when Substrate is disabled/misconfigured — the
 * page just shows an empty state.
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const kindsParam = searchParams.get("kinds");
  const kinds = kindsParam
    ? (kindsParam.split(",").filter((k): k is Kind => (VALID_KINDS as readonly string[]).includes(k)))
    : undefined;

  let results: MemoryRow[];
  if (q) {
    results = await searchMemory(q, { kinds, limit: 50 });
  } else {
    results = await listMemory({ kinds, superseded: false, limit: 50 });
  }

  return NextResponse.json({ results });
}
