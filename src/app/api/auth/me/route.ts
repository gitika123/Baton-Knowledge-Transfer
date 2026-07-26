import { NextResponse } from "next/server";
import { getProfileFromRequest } from "@/lib/auth/request";

export const runtime = "nodejs";

export async function GET(req: Request): Promise<Response> {
  const profile = await getProfileFromRequest(req);
  return NextResponse.json({ profile });
}
