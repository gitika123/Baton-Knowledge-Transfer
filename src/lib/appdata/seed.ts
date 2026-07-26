import type { AppData, Profile, Role } from "./port";

/**
 * Seed the 4 demo persona accounts . Idempotent — re-running
 * upserts by email. Marcus's departure_date = today + 24 days.
 */

const PERSONAS: Array<Omit<Profile, "departure_date" | "graph_person_id"> & { departure_date: string | null }> = [
  {
    user_id: "00000000-0000-4000-8000-000000000001",
    email: "admin@marquee.demo",
    name: "Admin",
    role: "admin" as Role,
    avatar_url: null,
    departure_date: null,
  },
  {
    user_id: "00000000-0000-4000-8000-000000000002",
    email: "marcus@marquee.demo",
    name: "Marcus Webb",
    role: "expert" as Role,
    avatar_url: null,
    departure_date: isoDaysFromNow(24),
  },
  {
    user_id: "00000000-0000-4000-8000-000000000003",
    email: "jamie@marquee.demo",
    name: "Jamie Torres",
    role: "receiver" as Role,
    avatar_url: null,
    departure_date: null,
  },
  {
    user_id: "00000000-0000-4000-8000-000000000004",
    email: "alex@marquee.demo",
    name: "Alex Kim",
    role: "receiver" as Role,
    avatar_url: null,
    departure_date: null,
  },
];

export function isoDaysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedProfiles(appdata: AppData): Promise<void> {
  for (const p of PERSONAS) {
    await appdata.upsertProfile({
      user_id: p.user_id,
      email: p.email,
      name: p.name,
      role: p.role,
      avatar_url: p.avatar_url,
      departure_date: p.departure_date,
      graph_person_id: null,
    });
  }
}

export const SEEDED_PERSONAS = PERSONAS;
