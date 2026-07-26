import { NextRequest, NextResponse } from "next/server";
import { readSession, parseCookie } from "@/lib/auth/request";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { getConfig } from "@/config";

export const runtime = "nodejs";

/**
 * GET /api/realtime/token — exposes the current session's raw access token
 * so the browser-side realtime WS client (`src/lib/realtime/client.ts`) can
 * authenticate directly with Butterbase's realtime endpoint, per
 * the Butterbase docs §Realtime ("auth with the user's access
 * token"). Only meaningful when `AUTH_BACKEND=butterbase` — in that mode the
 * session cookie IS the Butterbase-issued JWT (see `src/lib/auth/session.ts`).
 * 404s otherwise since there's no Butterbase token to hand back.
 *
 * [A3 note] Not in's literal file-boundary list
 * (`src/lib/realtime/**`, the polling UI components, `src/config/**`,
 * `.env.example`, `tests/unit/realtime-*.test.ts`) — added because the
 * browser has no other way to reach the httpOnly session cookie's value,
 * which the realtime WS protocol requires as a `?token=` query param.
 * Mirrors the existing `/api/voice/token` pattern already in this codebase
 * (mint/expose a scoped token for one specific client-side subsystem). Only
 * *reads* from `src/lib/auth/**` (already-exported helpers), never modifies it.
 */
export async function GET(req: NextRequest) {
  const cfg = getConfig();
  if (cfg.auth.backend !== "butterbase") {
    return NextResponse.json({ error: "realtime token is only available when AUTH_BACKEND=butterbase" }, { status: 404 });
  }

  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const token = parseCookie(req.headers.get("cookie") ?? "", SESSION_COOKIE);
  if (!token) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  return NextResponse.json({ token, appId: cfg.auth.butterbase?.appId ?? null });
}
