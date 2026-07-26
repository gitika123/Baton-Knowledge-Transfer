import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { verifySession } from "@/lib/auth/session";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { loadConfig, ConfigError, _resetConfigCache } from "@/config";
import { validEnv, tempSqlitePath } from "../helpers/setup";
import { POST as loginPost } from "@/app/api/auth/login/route";

/**
 * Live integration tests for the AUTH_BACKEND=butterbase path:
 * end-user signup/login against the live app + JWKS verification + email-based
 * profile resolution. `APPDATA_BACKEND` stays sqlite here (its own temp DB
 * per test) — auth and appdata backends are independent flags.
 */

const appId = process.env.BUTTERBASE_APP_ID!;
const apiUrl = process.env.BUTTERBASE_API_URL!;
const origin = new URL(apiUrl).origin;

// Fixed, reused across runs (Butterbase signup is idempotent-by-tolerance and
// rate-limited to 5/15min) — avoids minting a fresh throwaway user every run.
const TEST_EMAIL = "a2-itest-fixed@marquee.demo";
const TEST_PASSWORD = "A2-Itest-Pw1!";

/**
 * Login-first bootstrap: only falls back to signup when the fixed user doesn't
 * exist yet (fresh app), so runs after persona provisioning never spend the
 * 5/15min signup budget. Returns false when the live block must be skipped
 * because the app's signup rate limit is exhausted (external, not a code bug).
 */
async function ensureSignedUp(): Promise<boolean> {
  if (await login()) return true;
  const res = await fetch(`${origin}/auth/${appId}/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD, display_name: "A2 Itest" }),
  });
  if (res.status === 429) {
    console.warn("[auth-butterbase.test] signup rate limit exhausted (429) — skipping live auth block this run");
    return false;
  }
  if (!res.ok && res.status !== 409) {
    throw new Error(`signup failed: ${res.status} ${await res.text()}`);
  }
  return true;
}

async function login(password = TEST_PASSWORD): Promise<{ access_token: string; expires_in: number } | null> {
  const res = await fetch(`${origin}/auth/${appId}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: TEST_EMAIL, password }),
  });
  if (!res.ok) return null;
  return res.json() as Promise<{ access_token: string; expires_in: number }>;
}

describe("config: BUTTERBASE_API_URL/APP_ID required only when AUTH_BACKEND=butterbase", () => {
  beforeEach(() => _resetConfigCache());

  it("local (default) auth backend does not require any BUTTERBASE_* var", () => {
    const env = validEnv();
    delete env.AUTH_BACKEND;
    delete env.BUTTERBASE_API_URL;
    delete env.BUTTERBASE_APP_ID;
    delete env.BUTTERBASE_API_KEY;
    const cfg = loadConfig(env);
    expect(cfg.auth.backend).toBe("local");
    expect(cfg.auth.butterbase).toBeUndefined();
  });

  for (const key of ["BUTTERBASE_API_URL", "BUTTERBASE_APP_ID"]) {
    it(`butterbase auth backend throws naming ${key} when it is missing`, () => {
      const env = validEnv();
      env.AUTH_BACKEND = "butterbase";
      delete env.APPDATA_BACKEND; // appdata stays sqlite; auth's own requirement must still fire
      delete env[key];
      expect(() => loadConfig(env)).toThrow(ConfigError);
      try {
        loadConfig(env);
      } catch (e) {
        expect((e as Error).message).toContain(key);
      }
    });
  }

  it("does not require BUTTERBASE_API_KEY for auth (signup/login/JWKS are public endpoints)", () => {
    const env = validEnv();
    env.AUTH_BACKEND = "butterbase";
    delete env.APPDATA_BACKEND;
    delete env.BUTTERBASE_API_KEY;
    const cfg = loadConfig(env);
    expect(cfg.auth.backend).toBe("butterbase");
    expect(cfg.auth.butterbase).toEqual({ apiUrl: env.BUTTERBASE_API_URL, appId: env.BUTTERBASE_APP_ID });
  });
});

describe("auth: AUTH_BACKEND=butterbase (live)", () => {
  // Integration tests run in a single shared fork (vitest.config.ts) — restore every env
  // var we touch so later, unrelated test files don't inherit a stale sqlite path/backend.
  const originalSqlitePath = process.env.APPDATA_SQLITE_PATH;
  const originalAuthBackend = process.env.AUTH_BACKEND;
  let liveAvailable = false;

  beforeAll(async () => {
    // Once for the whole file — login-first; signup only for a fresh app (5/15min limit).
    liveAvailable = await ensureSignedUp();
  });

  beforeEach(() => {
    _resetAppData();
    _resetConfigCache();
    process.env.APPDATA_SQLITE_PATH = tempSqlitePath();
    process.env.AUTH_BACKEND = "butterbase";
  });

  afterAll(() => {
    if (originalSqlitePath === undefined) delete process.env.APPDATA_SQLITE_PATH;
    else process.env.APPDATA_SQLITE_PATH = originalSqlitePath;
    if (originalAuthBackend === undefined) delete process.env.AUTH_BACKEND;
    else process.env.AUTH_BACKEND = originalAuthBackend;
    _resetAppData();
    _resetConfigCache();
  });

  it("verifySession resolves the Butterbase access token to our stable local profile by email", async (ctx) => {
    if (!liveAvailable) return ctx.skip();
    const tokens = await login();
    expect(tokens?.access_token).toBeTruthy();
    expect(tokens?.expires_in).toBeGreaterThan(0);

    const appdata = await getAppData();
    await appdata.upsertProfile({
      user_id: "11111111-2222-4333-8444-555555555555",
      email: TEST_EMAIL,
      name: "A2 Itest",
      role: "receiver",
      avatar_url: null,
      departure_date: null,
      graph_person_id: null,
    });

    const payload = await verifySession(tokens!.access_token);
    expect(payload?.userId).toBe("11111111-2222-4333-8444-555555555555");
    expect(payload?.email).toBe(TEST_EMAIL);
    expect(payload?.role).toBe("receiver");
  });

  it("valid Butterbase token but no matching local profile → null, not a throw", async (ctx) => {
    if (!liveAvailable) return ctx.skip();
    const tokens = await login();
    await getAppData(); // seeds the 4 marquee personas only — TEST_EMAIL has no profile here
    const payload = await verifySession(tokens!.access_token);
    expect(payload).toBeNull();
  });

  it("garbage token fails verification", async () => {
    await getAppData();
    expect(await verifySession("not-a-jwt")).toBeNull();
    expect(await verifySession(null)).toBeNull();
  });

  it("login route proxies to Butterbase, sets the access token as the session cookie", async (ctx) => {
    if (!liveAvailable) return ctx.skip();
    const appdata = await getAppData();
    await appdata.upsertProfile({
      user_id: "11111111-2222-4333-8444-555555555555",
      email: TEST_EMAIL,
      name: "A2 Itest",
      role: "receiver",
      avatar_url: null,
      departure_date: null,
      graph_person_id: null,
    });

    const res = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
      }),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie");
    expect(setCookie).toContain("baton_session=");
    const raw = (setCookie?.match(/baton_session=([^;]+)/) ?? [])[1];
    const payload = await verifySession(decodeURIComponent(raw));
    expect(payload?.userId).toBe("11111111-2222-4333-8444-555555555555");
  });

  it("login route rejects a wrong password with 401 and no cookie", async (ctx) => {
    if (!liveAvailable) return ctx.skip();
    const res = await loginPost(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: TEST_EMAIL, password: "Totally-Wrong-Pw1!" }),
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBe(null);
  });
});
