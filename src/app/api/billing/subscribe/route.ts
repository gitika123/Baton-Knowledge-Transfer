import { NextResponse } from "next/server";
import { readSession, parseCookie } from "@/lib/auth/request";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { createCheckout } from "@/lib/billing";

export const runtime = "nodejs";

/** POST /api/billing/subscribe — returns Stripe Checkout URL (soft gate: demo keeps working without pay). */
export async function POST(req: Request) {
  const session = await readSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "admin") {
    return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
  }

  const cookieHeader = req.headers.get("cookie") ?? "";
  const userJwt = parseCookie(cookieHeader, SESSION_COOKIE);
  if (!userJwt) {
    return NextResponse.json({ error: "missing session token" }, { status: 401 });
  }

  try {
    const url = await createCheckout(userJwt);
    return NextResponse.json({ url });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
