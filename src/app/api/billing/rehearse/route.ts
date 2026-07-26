import { NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { BILLING_REHEARSAL_COOKIE } from "@/lib/billing";
import { cookieOptions } from "@/lib/auth/session";

export const runtime = "nodejs";

/** POST /api/billing/rehearse — pitch demo subscribe when Connect isn't ready. No Stripe charge. */
export async function POST(req: Request) {
  const session = await readSession(req);
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (session.role !== "admin") return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });

  const { getConfig } = await import("@/config");
  if (!getConfig().demo.billingRehearsal) {
    return NextResponse.json({ error: "DEMO_BILLING_REHEARSAL is not enabled" }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true, rehearsal: true });
  res.cookies.set(BILLING_REHEARSAL_COOKIE, "active", { ...cookieOptions(), maxAge: 60 * 60 * 24 });
  return res;
}

/** DELETE /api/billing/rehearse — clear rehearsal subscription state. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(BILLING_REHEARSAL_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
}
