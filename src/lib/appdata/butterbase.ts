import type { AppData, Profile, Role } from "./port";

/**
 * Butterbase backend for the `appdata` port. Talks to the
 * auto-generated Data API (`GET/POST/PATCH/DELETE /v1/{app_id}/{table}`,
 * PostgREST-style filters) on the app's own Postgres — no raw SQL.
 *
 * `apiUrl` is expected to already include the app id, i.e.
 * `https://api.butterbase.ai/v1/{app_id}` (see `.env.example`), so table
 * routes are simply `${apiUrl}/{table}`.
 *
 * Route quirk (verified live): the `/{table}/{id}` single-row
 * routes validate that `{id}` is UUID-shaped *before* touching the table,
 * regardless of the column's actual type — filtered list routes
 * (`?column=eq.value`) don't have that restriction. So every lookup here
 * goes through a filtered GET, and only `PATCH .../{id}` (used for updates,
 * where the id always came back from a previous row) relies on the id
 * already being a real UUID, which is true for every profile we seed/create.
 */

export interface ButterbaseAppDataConfig {
  apiUrl: string;
  appId: string;
  apiKey: string;
}

function rowToProfile(r: Record<string, unknown> | undefined): Profile | null {
  if (!r) return null;
  return {
    user_id: String(r.user_id),
    email: String(r.email),
    name: String(r.name),
    role: String(r.role) as Role,
    avatar_url: (r.avatar_url as string | null) ?? null,
    departure_date: (r.departure_date as string | null) ?? null,
    graph_person_id: (r.graph_person_id as string | null) ?? null,
  };
}

export class ButterbaseAppData implements AppData {
  constructor(private readonly cfg: ButterbaseAppDataConfig) {}

  /** Single fetch helper: auth header, JSON body/parsing, error surfacing. */
  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${this.cfg.apiUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.cfg.apiKey}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Butterbase Data API ${init.method ?? "GET"} ${path} -> ${res.status}: ${body}`);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async migrate(): Promise<void> {
    // No-op: schema is managed out-of-band via MCP `manage_schema`
    // (migration_id 1, mirroring the SQLite DDL, already applied).
  }

  async getProfileByEmail(email: string): Promise<Profile | null> {
    const rows = await this.req<Record<string, unknown>[]>(`/profiles?email=eq.${encodeURIComponent(email)}&limit=1`);
    return rowToProfile(rows[0]);
  }

  async getProfileById(userId: string): Promise<Profile | null> {
    const rows = await this.req<Record<string, unknown>[]>(`/profiles?user_id=eq.${encodeURIComponent(userId)}&limit=1`);
    return rowToProfile(rows[0]);
  }

  async listProfiles(): Promise<Profile[]> {
    const rows = await this.req<Record<string, unknown>[]>(`/profiles?order=name.asc`);
    return rows.map((r) => rowToProfile(r)!);
  }

  async upsertProfile(p: Profile): Promise<void> {
    const existing = await this.req<Record<string, unknown>[]>(`/profiles?email=eq.${encodeURIComponent(p.email)}&limit=1`);
    if (existing.length > 0) {
      // Match sqlite's ON CONFLICT(email) semantics: keep the existing user_id, update the rest.
      //
      // PLATFORM BUG + WORKAROUND (verified live): the
      // Data API's single-row routes (`/{table}/{id}`) hardcode the literal SQL
      // column name "id" regardless of the table's declared primary key — and
      // `profiles`' real PK is `user_id`. Workaround (migration_id 2): `profiles`
      // now carries an extra `id uuid DEFAULT gen_random_uuid()` column with a
      // unique index, purely so the hardcoded route has something to match. We
      // PATCH by that row `id` (returned by the filtered GET above). Bug reported
      // to Butterbase; keep the try/catch so app boot (`seedProfiles()`) survives
      // any regression.
      const rowId = String(existing[0].id);
      try {
        await this.req(`/profiles/${encodeURIComponent(rowId)}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: p.name,
            role: p.role,
            avatar_url: p.avatar_url,
            departure_date: p.departure_date,
            graph_person_id: p.graph_person_id,
          }),
        });
      } catch (err) {
        console.warn(`[ButterbaseAppData] upsertProfile: update for ${p.email} failed, keeping existing row:`, err);
      }
      return;
    }
    await this.req(`/profiles`, { method: "POST", body: JSON.stringify(p) });
  }

  async pollQuestions(routedToUserId: string, statuses: string[]): Promise<unknown[]> {
    if (statuses.length === 0) return [];
    const statusList = statuses.map((s) => encodeURIComponent(s)).join(",");
    return this.req<unknown[]>(
      `/questions?routed_to_user_id=eq.${encodeURIComponent(routedToUserId)}&status=in.(${statusList})&order=created_at.asc`,
    );
  }

  async pollNotifications(userId: string): Promise<unknown[]> {
    return this.req<unknown[]>(
      `/notifications?user_id=eq.${encodeURIComponent(userId)}&read_at=is.null&order=created_at.asc`,
    );
  }

  async close(): Promise<void> {
    // Stateless HTTP client — nothing to close.
  }
}
