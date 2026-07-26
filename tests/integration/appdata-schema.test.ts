import { describe, it, expect } from "vitest";
import { SqliteAppData } from "@/lib/appdata/sqlite";
import { tempSqlitePath } from "../helpers/setup";

const EXPECTED_TABLES = [
  "profiles",
  "kt_sessions",
  "session_members",
  "documents",
  "questions",
  "notifications",
  "transcript_turns",
];

describe("appdata SQLite schema", () => {
  it("migrate creates all D3 tables", async () => {
    const db = new SqliteAppData(tempSqlitePath());
    await db.migrate();
    const tables = (db as unknown as { db: { prepare: (s: string) => { all: () => { name: string }[] } } })
      .db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => r.name);
    for (const t of EXPECTED_TABLES) expect(tables).toContain(t);
    await db.close();
  });

  it("insert/read roundtrip for profiles", async () => {
    const db = new SqliteAppData(tempSqlitePath());
    await db.migrate();
    const profile = {
      user_id: "test-1",
      email: "test@marquee.demo",
      name: "Test Person",
      role: "receiver" as const,
      avatar_url: null,
      departure_date: null,
      graph_person_id: null,
    };
    await db.upsertProfile(profile);
    const got = await db.getProfileByEmail("test@marquee.demo");
    expect(got).not.toBeNull();
    expect(got?.name).toBe("Test Person");
    expect(got?.role).toBe("receiver");
    const byId = await db.getProfileById("test-1");
    expect(byId?.email).toBe("test@marquee.demo");
    await db.close();
  });

  it("re-running migrations is idempotent", async () => {
    const db = new SqliteAppData(tempSqlitePath());
    await db.migrate();
    await expect(db.migrate()).resolves.not.toThrow();
    await db.migrate();
    const profile = {
      user_id: "test-2",
      email: "idem@marquee.demo",
      name: "Idem",
      role: "admin" as const,
      avatar_url: null,
      departure_date: null,
      graph_person_id: null,
    };
    await db.upsertProfile(profile);
    const all = await db.listProfiles();
    expect(all.filter((p) => p.email === "idem@marquee.demo")).toHaveLength(1);
    await db.close();
  });

  it("upsert on conflict updates by email without duplicating", async () => {
    const db = new SqliteAppData(tempSqlitePath());
    await db.migrate();
    const base = {
      user_id: "test-3",
      email: "dup@marquee.demo",
      name: "Orig",
      role: "receiver" as const,
      avatar_url: null,
      departure_date: null,
      graph_person_id: null,
    };
    await db.upsertProfile(base);
    await db.upsertProfile({ ...base, name: "Updated" });
    const all = await db.listProfiles();
    expect(all.filter((p) => p.email === "dup@marquee.demo")).toHaveLength(1);
    expect((await db.getProfileByEmail("dup@marquee.demo"))?.name).toBe("Updated");
    await db.close();
  });
});
