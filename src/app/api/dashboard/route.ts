import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { readQuery } from "@/lib/graph";
import { computeDaysLeft } from "@/lib/dashboard/countdown";
import { assembleCoverage, type ProjectCoverage } from "@/lib/dashboard/coverage";

export const runtime = "nodejs";

/**
 * GET /api/dashboard — admin dashboard data (D11).
 * Returns people, sessions, coverage, and triage questions.
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "admin") {
    return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  // People with countdown badges
  const people = db.prepare(
    `SELECT user_id, name, role, departure_date, avatar_url, graph_person_id
     FROM profiles ORDER BY name`,
  ).all() as Array<any>;

  const peopleWithCountdown = people.map((p) => ({
    ...p,
    countdown: computeDaysLeft(p.departure_date),
  }));

  // Sessions
  const sessions = db.prepare(
    `SELECT s.id, s.title, s.kind, s.status, s.held_at, s.project_key,
            p.name AS giver_name
     FROM kt_sessions s
     LEFT JOIN profiles p ON s.giver_user_id = p.user_id
     ORDER BY s.held_at DESC`,
  ).all() as Array<any>;

  // Coverage per project
  let coverage: ProjectCoverage[] = [];
  try {
    const projects = await readQuery<{ id: string; name: string }>(
      `MATCH (pr:Project) RETURN pr.id AS id, pr.name AS name`,
    );

    const coverageData: ProjectCoverage[] = [];
    for (const project of projects) {
      const totalResult = await readQuery<{ count: number }>(
        `MATCH (g:Gap { projectId: $pid }) RETURN count(g) AS count`,
        { pid: project.id },
      );
      const filledResult = await readQuery<{ count: number }>(
        `MATCH (g:Gap { projectId: $pid, status: 'filled' }) RETURN count(g) AS count`,
        { pid: project.id },
      );
      const total = totalResult[0]?.count ?? 0;
      const filled = filledResult[0]?.count ?? 0;
      coverageData.push(assembleCoverage(project.id, project.name, filled, total));
    }
    coverage = coverageData;
  } catch {
    // Graph might not be available
  }

  // Triage questions
  const triage = db.prepare(
    `SELECT q.id, q.text, q.asker_user_id, q.routed_to_user_id, q.status, q.created_at,
            p.name AS asker_name
     FROM questions q
     LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE q.status = 'triage'
     ORDER BY q.created_at DESC`,
  ).all() as Array<any>;

  // Experts for reassignment
  const experts = db.prepare(
    `SELECT user_id, name FROM profiles WHERE role = 'expert' ORDER BY name`,
  ).all() as Array<any>;

  return NextResponse.json({
    people: peopleWithCountdown,
    sessions,
    coverage,
    triage,
    experts,
  });
}
