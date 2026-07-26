import { NextResponse } from "next/server";
import { readSession, parseCookie } from "@/lib/auth/request";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { getBillingStatus, BILLING_REHEARSAL_COOKIE } from "@/lib/billing";

export const runtime = "nodejs";

/** GET /api/billing/status — plan + subscription for Admin billing card (never gates features). */
export async function GET(req: Request) {
  const session = await readSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "admin") {
    return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
  }

  const cookieHeader = req.headers.get("cookie") ?? "";
  const userJwt = parseCookie(cookieHeader, SESSION_COOKIE);
  const rehearsalActive = parseCookie(cookieHeader, BILLING_REHEARSAL_COOKIE) === "active";
  const status = await getBillingStatus(userJwt, rehearsalActive);
  return NextResponse.json(status);
}
