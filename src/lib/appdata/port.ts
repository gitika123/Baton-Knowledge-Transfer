/**
 * The `appdata` port . Two backends behind one interface:
 * local SQLite (default) and Butterbase (swap target). `APPDATA_BACKEND`
 * selects the backend via config.
 *
 * wires the port + SQLite backend with the full D3 DDL and the
 * `profiles` consumer. Other tables are created now; consumers land later.
 */

export type Role = "admin" | "expert" | "receiver";

export interface Profile {
  user_id: string;
  email: string;
  name: string;
  role: Role;
  avatar_url: string | null;
  departure_date: string | null;
  graph_person_id: string | null;
}

export interface AppData {
  /** Run idempotent migrations creating the full D3 table set. */
  migrate(): Promise<void>;

  // ── profiles ──
  getProfileByEmail(email: string): Promise<Profile | null>;
  getProfileById(userId: string): Promise<Profile | null>;
  listProfiles(): Promise<Profile[]>;
  upsertProfile(p: Profile): Promise<void>;

  // ── change subscriptions (realtime port; SQLite = polling) ──
  /** Poll for questions routed to a user with status in the given set. */
  pollQuestions(routedToUserId: string, statuses: string[]): Promise<unknown[]>;
  /** Poll for notifications for a user not yet read. */
  pollNotifications(userId: string): Promise<unknown[]>;

  /** Close connections. */
  close(): Promise<void>;
}

let _instance: AppData | null = null;

export async function getAppData(): Promise<AppData> {
  if (_instance) return _instance;
  const { getConfig } = await import("@/config");
  const cfg = getConfig();
  const { seedProfiles } = await import("@/lib/appdata/seed");
  if (cfg.appdata.backend === "butterbase") {
    if (!cfg.appdata.butterbase) {
      throw new Error("APPDATA_BACKEND=butterbase requires BUTTERBASE_API_URL/APP_ID/API_KEY.");
    }
    const { ButterbaseAppData } = await import("@/lib/appdata/butterbase");
    _instance = new ButterbaseAppData(cfg.appdata.butterbase);
    await _instance.migrate();
    await seedProfiles(_instance);
    return _instance;
  }
  const { SqliteAppData } = await import("@/lib/appdata/sqlite");
  const path = process.env.APPDATA_SQLITE_PATH ?? "./.data/baton.sqlite";
  _instance = new SqliteAppData(path);
  await _instance.migrate();
  await seedProfiles(_instance);
  return _instance;
}

/** Test-only: reset the cached singleton. */
export function _resetAppData(): void {
  _instance = null;
}
