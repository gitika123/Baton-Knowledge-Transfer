"use client";

import { useState, useEffect, useCallback } from "react";
import { BillingCard } from "@/components/BillingCard";

interface Person {
  user_id: string;
  name: string;
  role: string;
  departure_date: string | null;
  avatar_url: string | null;
  countdown: { daysLeft: number; label: string; status: string };
}

interface SessionRow {
  id: string;
  title: string;
  kind: string;
  status: string;
  held_at: string;
  project_key: string;
  giver_name: string;
}

interface Coverage {
  projectKey: string;
  projectName: string;
  totalGaps: number;
  filledGaps: number;
  coveragePercent: number;
}

interface TriageQuestion {
  id: string;
  text: string;
  asker_name: string;
  status: string;
  created_at: string;
}

interface DashboardData {
  people: Person[];
  sessions: SessionRow[];
  coverage: Coverage[];
  triage: TriageQuestion[];
  experts: Array<{ user_id: string; name: string }>;
}

export default function AdminDashboardClient() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reassigning, setReassigning] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard");
      if (res.ok) {
        const d = await res.json();
        setData(d);
      } else {
        setError("Failed to load dashboard data");
      }
    } catch {
      setError("Failed to load dashboard data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function reassign(questionId: string, assigneeUserId: string) {
    setReassigning(questionId);
    try {
      const res = await fetch("/api/escalations/reassign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId, assigneeUserId }),
      });
      if (res.ok) {
        await loadData();
      }
    } catch {
      // ignore
    } finally {
      setReassigning(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6 animate-pulse">
            <div className="h-4 bg-zinc-800 rounded w-1/4 mb-3"></div>
            <div className="h-8 bg-zinc-800/50 rounded w-1/2"></div>
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-900/30 border border-red-700/50 rounded-xl p-6">
        <p className="text-red-300">{error}</p>
        <button onClick={loadData} className="mt-2 text-sm text-red-400 underline">Retry</button>
      </div>
    );
  }

  if (!data) return null;

  const statusColors: Record<string, string> = {
    active: "bg-emerald-500/20 text-emerald-300",
    departing: "bg-amber-500/20 text-amber-300",
    departed: "bg-red-500/20 text-red-300",
  };

  const sessionStatusColors: Record<string, string> = {
    active: "bg-emerald-500/20 text-emerald-300",
    scheduled: "bg-amber-500/20 text-amber-300",
    done: "bg-zinc-500/20 text-zinc-300",
  };

  return (
    <div className="space-y-6">
      <BillingCard />

      {/* Triage list */}
      {data.triage.length > 0 && (
        <div className="bg-amber-900/20 border border-amber-700/50 rounded-xl p-4">
          <h2 className="text-sm font-semibold text-amber-300 mb-3">
            Triage — {data.triage.length} unroutable question{data.triage.length > 1 ? "s" : ""}
          </h2>
          <div className="space-y-2">
            {data.triage.map((q) => (
              <div key={q.id} className="flex items-center gap-3 bg-zinc-900/50 rounded-lg p-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-zinc-200 line-clamp-2">{q.text}</p>
                  <p className="text-xs text-zinc-500 mt-1">from {q.asker_name ?? "Unknown"}</p>
                </div>
                <select
                  onChange={(e) => e.target.value && reassign(q.id, e.target.value)}
                  disabled={reassigning === q.id}
                  className="text-xs bg-zinc-800 border border-zinc-700 rounded px-2 py-1 text-zinc-200"
                  defaultValue=""
                >
                  <option value="" disabled>Reassign to...</option>
                  {data.experts.map((e) => (
                    <option key={e.user_id} value={e.user_id}>{e.name}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Three panels */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* People panel */}
        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4">
          <h2 className="text-sm font-semibold text-zinc-300 mb-3">People</h2>
          {data.people.length === 0 ? (
            <p className="text-xs text-zinc-600">No people yet.</p>
          ) : (
            <div className="space-y-2">
              {data.people.map((p) => (
                <div key={p.user_id} className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-teal-700 flex items-center justify-center text-white text-xs font-bold">
                    {p.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-zinc-200 truncate">{p.name}</p>
                    <p className="text-xs text-zinc-500">{p.role}</p>
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded ${statusColors[p.countdown.status] ?? "bg-zinc-700 text-zinc-300"}`}>
                    {p.countdown.label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sessions panel */}
        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4">
          <h2 className="text-sm font-semibold text-zinc-300 mb-3">Sessions</h2>
          {data.sessions.length === 0 ? (
            <p className="text-xs text-zinc-600">No sessions yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {data.sessions.map((s) => (
                <a
                  key={s.id}
                  href={`/interview?session=${s.id}`}
                  className="block bg-zinc-800/50 rounded-lg p-2 hover:bg-zinc-800 transition-colors"
                >
                  <p className="text-sm text-zinc-200 truncate">{s.title}</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className={`text-xs px-1.5 py-0.5 rounded ${sessionStatusColors[s.status] ?? "bg-zinc-700 text-zinc-300"}`}>
                      {s.status}
                    </span>
                    <span className="text-xs text-zinc-500">{s.kind}</span>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>

        {/* Knowledge coverage panel */}
        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4">
          <h2 className="text-sm font-semibold text-zinc-300 mb-3">Knowledge Coverage</h2>
          {data.coverage.length === 0 ? (
            <p className="text-xs text-zinc-600">No projects yet.</p>
          ) : (
            <div className="space-y-3">
              {data.coverage.map((c) => (
                <div key={c.projectKey}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm text-zinc-200">{c.projectName}</span>
                    <span className="text-xs text-zinc-400">{c.coveragePercent}%</span>
                  </div>
                  <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-teal-600 to-cyan-500 transition-all duration-500"
                      style={{ width: `${c.coveragePercent}%` }}
                    />
                  </div>
                  <p className="text-xs text-zinc-600 mt-1">
                    {c.filledGaps}/{c.totalGaps} gaps filled
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
