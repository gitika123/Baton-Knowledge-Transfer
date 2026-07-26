/**
 * Marquee demo personas . The single source of truth for the
 * fictional cast. `hasAccount` false means the person is a graph `Person`
 * node only (no auth profile) — Sofia, who departed before the demo.
 */

export type PersonaStatus = "active" | "departing" | "departed";
export type PersonaRole = "admin" | "expert" | "receiver";

export interface Persona {
  name: string;
  email: string | null;
  role: PersonaRole;
  status: PersonaStatus;
  title: string;
  owns: string[];
  hasAccount: boolean;
  departureDate?: string;
  joinedSummary?: string;
}

function isoDaysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export const PERSONAS: Persona[] = [
  {
    name: "Marcus Webb",
    email: "marcus@marquee.demo",
    role: "expert",
    status: "departing",
    title: "Principal Engineer, Video Delivery",
    owns: ["Relay", "Showrunner"],
    hasAccount: true,
    departureDate: isoDaysFromNow(24),
    joinedSummary: "11 years at Marquee; last day is 3 days before Fight Night.",
  },
  {
    name: "Sofia Reyes",
    email: null,
    role: "expert",
    status: "departed",
    title: "Principal Engineer, Encoding (former)",
    owns: ["Forge"],
    hasAccount: false,
    joinedSummary: "Built Forge; departed ~10 months ago. KT transcript preserved.",
  },
  {
    name: "Jamie Torres",
    email: "jamie@marquee.demo",
    role: "receiver",
    status: "active",
    title: "SRE — Video Delivery backfill",
    owns: [],
    hasAccount: true,
    joinedSummary: "3 weeks in; inheriting Marcus's on-call.",
  },
  {
    name: "Alex Kim",
    email: "alex@marquee.demo",
    role: "receiver",
    status: "active",
    title: "Backend Engineer (adjacent team)",
    owns: [],
    hasAccount: true,
    joinedSummary: "Backend engineer on the team adjacent to Video Delivery.",
  },
  {
    name: "Admin",
    email: "admin@marquee.demo",
    role: "admin",
    status: "active",
    title: "Engineering Director",
    owns: [],
    hasAccount: true,
    joinedSummary: "Eng Director overseeing Video Delivery.",
  },
];
