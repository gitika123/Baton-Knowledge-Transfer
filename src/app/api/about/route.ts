import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getConfig } from "@/config";

export const runtime = "nodejs";

/**
 * GET /api/about — model IDs + adapter names from live config (D12 integrity).
 * Shows what's actually wired — supports the "no mock" integrity line.
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const config = getConfig();

  return NextResponse.json({
    models: config.models,
    embedModelId: config.embed.modelId,
    embedDim: config.embed.dim,
    appdataBackend: config.appdata.backend,
    authBackend: config.auth.backend,
    billingEnabled: config.auth.backend === "butterbase",
    llmRouterBaseUrl: config.router.baseUrl,
    retrievalTopK: config.retrieval.topK,
    voiceTtsEnabled: config.voice.ttsEnabled,
    budgetUsd: config.budget.usd,
  });
}
