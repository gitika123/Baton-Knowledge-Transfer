import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getConfig } from "@/config";

export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * POST /api/seed/reset — dev-guarded by config.demo.allowReset.
 * Wipes graph + app tables, re-ingests all seed content.
 */
export async function POST(req: NextRequest) {
  const cfg = getConfig();
  if (!cfg.demo.allowReset) {
    return NextResponse.json({ error: "reset disabled (DEMO_ALLOW_RESET=false)" }, { status: 403 });
  }

  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "admin") {
    return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
  }

  // Delegate to the seed-reset script via dynamic import
  try {
    const { exec } = await import("node:child_process");
    return new Promise((resolve) => {
      exec(
        "npx tsx scripts/seed-reset.ts",
        { cwd: process.cwd(), env: process.env, timeout: 180000 },
        (error, stdout, stderr) => {
          if (error) {
            resolve(NextResponse.json({ error: error.message, stdout, stderr }, { status: 500 }));
          } else {
            resolve(NextResponse.json({ stdout, stderr }));
          }
        },
      );
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
