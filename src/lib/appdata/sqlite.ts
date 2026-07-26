import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AppData, Profile, Role } from "./port";

const DDL = [
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','expert','receiver')),
    avatar_url TEXT,
    departure_date TEXT,
    graph_person_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS kt_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('legacy','live','digest')),
    status TEXT NOT NULL CHECK (status IN ('scheduled','active','processed')),
    giver_user_id TEXT NOT NULL,
    project_key TEXT NOT NULL,
    held_at TEXT,
    graph_session_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS session_members (
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (session_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL CHECK (doc_type IN ('wiki','runbook','policy','issues','transcript')),
    project_key TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    ingest_status TEXT NOT NULL CHECK (ingest_status IN ('pending','processing','done','failed')),
    graph_document_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    asker_user_id TEXT NOT NULL,
    routed_to_user_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('open','queued','asked','resolved','delivered','triage','dismissed')),
    confidence_at_refusal REAL,
    graph_question_id TEXT,
    resolved_in_session_id TEXT,
    answer_fact_graph_id TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('escalation_resolved','digest_ready')),
    payload_json TEXT NOT NULL,
    read_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS transcript_turns (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    speaker TEXT NOT NULL CHECK (speaker IN ('agent','expert')),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    candidate_id TEXT,
    candidate_type TEXT
  )`,
];

//: idempotent column additions for pre-existing databases
const MIGRATION_COLUMNS: Array<{ table: string; column: string; type: string }> = [
  { table: "transcript_turns", column: "candidate_id", type: "TEXT" },
  { table: "transcript_turns", column: "candidate_type", type: "TEXT" },
];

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

export class SqliteAppData implements AppData {
  private db: Database.Database;

  constructor(readonly dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
  }

  async migrate(): Promise<void> {
    const tx = this.db.transaction(() => {
      for (const stmt of DDL) this.db.exec(stmt);
    });
    tx();
    // Idempotent column additions (ALTER TABLE doesn't support IF NOT EXISTS in SQLite)
    for (const { table, column, type } of MIGRATION_COLUMNS) {
      try {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      } catch {
        // Column already exists — expected on re-run
      }
    }
  }

  async getProfileByEmail(email: string): Promise<Profile | null> {
    return rowToProfile(this.db.prepare("SELECT * FROM profiles WHERE email = ?").get(email) as Record<string, unknown> | undefined);
  }

  async getProfileById(userId: string): Promise<Profile | null> {
    return rowToProfile(this.db.prepare("SELECT * FROM profiles WHERE user_id = ?").get(userId) as Record<string, unknown> | undefined);
  }

  async listProfiles(): Promise<Profile[]> {
    const rows = this.db.prepare("SELECT * FROM profiles ORDER BY name").all() as Record<string, unknown>[];
    return rows.map((r) => rowToProfile(r)!);
  }

  async upsertProfile(p: Profile): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO profiles (user_id, email, name, role, avatar_url, departure_date, graph_person_id)
         VALUES (@user_id, @email, @name, @role, @avatar_url, @departure_date, @graph_person_id)
         ON CONFLICT(email) DO UPDATE SET
           name=excluded.name, role=excluded.role, avatar_url=excluded.avatar_url,
           departure_date=excluded.departure_date, graph_person_id=excluded.graph_person_id`,
      )
      .run(p);
  }

  async pollQuestions(routedToUserId: string, statuses: string[]): Promise<unknown[]> {
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => "?").join(",");
    return this.db
      .prepare(`SELECT * FROM questions WHERE routed_to_user_id = ? AND status IN (${placeholders}) ORDER BY created_at`)
      .all(routedToUserId, ...statuses);
  }

  async pollNotifications(userId: string): Promise<unknown[]> {
    return this.db.prepare("SELECT * FROM notifications WHERE user_id = ? AND read_at IS NULL ORDER BY created_at").all(userId);
  }

  /** Get the underlying Database instance (for seed/reset and admin queries). */
  getDb(): Database.Database {
    return this.db;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
