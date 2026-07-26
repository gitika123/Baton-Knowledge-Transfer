import { SignJWT, jwtVerify, createRemoteJWKSet, type JWTVerifyGetKey } from "jose";

/**
 * Session cookie verification .
 * Two backends behind one `verifySession()`, selected by `AUTH_BACKEND`:
 *  - `local` (default): our own HS256 JWT, signed with the demo shared password.
 *  - `butterbase`: the raw Butterbase access token is the cookie value; verified
 *    against the app's JWKS (`createRemoteJWKSet`, cached) instead of decoded
 *    locally. Butterbase's JWT has no `role` claim, so the profile is resolved
 *    by `email` (which IS in the token) through the appdata port to fill in our
 *    stable `userId`/`role` — this also sidesteps needing a `sub`-to-user_id
 *    mapping column, since `email` is already a unique key we can look up by.
 * HttpOnly, SameSite=Lax, Secure in production either way.
 */

const COOKIE_NAME = "baton_session";
const ISSUER = "baton";
const AUDIENCE = "baton-demo";

function secretKey(): Uint8Array {
  const pw = process.env.DEMO_SHARED_PASSWORD ?? "baton-dev-insecure-key";
  return new TextEncoder().encode(pw);
}

export interface SessionPayload {
  userId: string;
  email: string;
  role: "admin" | "expert" | "receiver";
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime("7d")
    .sign(secretKey());
}

async function verifyLocalSession(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey(), { issuer: ISSUER, audience: AUDIENCE });
    if (typeof payload.userId !== "string" || typeof payload.role !== "string") return null;
    return {
      userId: payload.userId as string,
      email: payload.email as string,
      role: payload.role as "admin" | "expert" | "receiver",
    };
  } catch {
    return null;
  }
}

let _jwks: JWTVerifyGetKey | null = null;
let _jwksUrl: string | null = null;

function jwksFor(jwksUrl: string): JWTVerifyGetKey {
  if (!_jwks || _jwksUrl !== jwksUrl) {
    _jwks = createRemoteJWKSet(new URL(jwksUrl));
    _jwksUrl = jwksUrl;
  }
  return _jwks;
}

async function verifyButterbaseSession(token: string): Promise<SessionPayload | null> {
  const { getConfig } = await import("@/config");
  const cfg = getConfig();
  const bb = cfg.auth.butterbase;
  if (!bb) return null;
  try {
    const jwksUrl = `${new URL(bb.apiUrl).origin}/auth/${bb.appId}/.well-known/jwks.json`;
    const { payload } = await jwtVerify(token, jwksFor(jwksUrl), { issuer: `butterbase:app:${bb.appId}` });
    if (typeof payload.email !== "string") return null;
    // No role claim on the Butterbase token — resolve our stable profile (and its
    // role) by email instead of trying to map Butterbase's own `sub` to a local id.
    const { getAppData } = await import("@/lib/appdata/port");
    const appdata = await getAppData();
    const profile = await appdata.getProfileByEmail(payload.email);
    if (!profile) return null;
    return { userId: profile.user_id, email: profile.email, role: profile.role };
  } catch {
    return null;
  }
}

export async function verifySession(token: string | undefined | null): Promise<SessionPayload | null> {
  if (!token) return null;
  const { getConfig } = await import("@/config");
  if (getConfig().auth.backend === "butterbase") return verifyButterbaseSession(token);
  return verifyLocalSession(token);
}

export const SESSION_COOKIE = COOKIE_NAME;

export function cookieOptions(): { httpOnly: boolean; sameSite: "lax" | "strict"; secure: boolean; path: string; maxAge: number } {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  };
}
