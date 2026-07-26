"use client";

import { useState, useEffect, useCallback } from "react";

interface MemoryRow {
  id?: string;
  kind?: string;
  title?: string;
  description?: string;
  rationale?: string;
  resolution_taken?: string;
  status?: string | null;
  source_artifact_id?: string | null;
  updated_at?: string;
  created_at?: string;
}

const KIND_OPTIONS = [
  { value: "decisions", label: "Decisions" },
  { value: "commitments", label: "Commitments" },
  { value: "learnings", label: "Learnings" },
] as const;

const KIND_COLORS: Record<string, string> = {
  decision: "bg-sky-500/15 text-sky-300 border-sky-500/25",
  commitment: "bg-violet-500/15 text-violet-300 border-violet-500/25",
  learning: "bg-pink-500/15 text-pink-300 border-pink-500/25",
  source_artifact: "bg-slate-500/15 text-slate-300 border-slate-500/25",
};

const KIND_BAR_COLORS: Record<string, string> = {
  decision: "#38bdf8",
  commitment: "#a78bfa",
  learning: "#f472b6",
  source_artifact: "#64748b",
};

export default function BrainClient() {
  const [query, setQuery] = useState("");
  const [activeKinds, setActiveKinds] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<MemoryRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (q: string, kinds: Set<string>) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (kinds.size > 0) params.set("kinds", Array.from(kinds).join(","));
      const res = await fetch(`/api/brain?${params.toString()}`);
      if (!res.ok) {
        setError("Failed to load institutional memory.");
        setRows([]);
        return;
      }
      const data = await res.json();
      setRows(data.results ?? []);
    } catch {
      setError("Failed to load institutional memory.");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(query, activeKinds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleKind(kind: string) {
    const next = new Set(activeKinds);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    setActiveKinds(next);
    load(query, next);
  }

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    load(query, activeKinds);
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSearch} className="flex gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search decisions, commitments, learnings…"
          className="flex-1 bg-bg-elevated border border-white/10 rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/30 transition-colors"
        />
        <button
          type="submit"
          className="px-5 py-2.5 text-sm rounded-xl bg-accent hover:bg-accent-soft text-bg-base font-medium transition-colors"
        >
          Search
        </button>
      </form>

      <div className="flex gap-2">
        {KIND_OPTIONS.map((k) => (
          <button
            key={k.value}
            onClick={() => toggleKind(k.value)}
            className={`text-xs px-3.5 py-1.5 rounded-full border transition-colors ${
              activeKinds.has(k.value)
                ? "bg-accent/15 border-accent/40 text-accent"
                : "bg-bg-elevated border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20"
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-bg-panel/60 border border-white/10 rounded-xl p-4 animate-pulse">
              <div className="h-4 bg-bg-elevated rounded w-1/3 mb-2"></div>
              <div className="h-3 bg-bg-elevated/60 rounded w-2/3"></div>
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-6">
          <p className="text-red-300 text-sm">{error}</p>
        </div>
      )}

      {!loading && !error && rows && rows.length === 0 && (
        <div className="bg-bg-panel/60 border border-white/10 rounded-xl p-6 text-center">
          <p className="text-sm text-slate-400">
            No institutional memory yet.
          </p>
          <p className="text-xs text-slate-600 mt-2 max-w-lg mx-auto leading-relaxed">
            Baton&apos;s Brain fills up as escalations get resolved — every resolved question is
            recorded as a learning in Butterbase Substrate, linked back to the KT session it
            came from. If Substrate isn&apos;t configured for this environment
            (<code className="text-slate-500">SUBSTRATE_BACKEND=butterbase</code> + a
            substrate-scoped API key), this stays empty.
          </p>
        </div>
      )}

      {!loading && !error && rows && rows.length > 0 && (
        <div className="space-y-3">
          {rows.map((row, i) => (
            <div
              key={row.id ?? i}
              className="bg-bg-panel/60 border border-white/10 rounded-xl p-4 pl-5 relative hover:border-white/20 transition-colors"
            >
              <span
                className="absolute left-0 top-3 bottom-3 w-[3px] rounded-full"
                style={{ backgroundColor: KIND_BAR_COLORS[row.kind ?? ""] ?? "#64748b" }}
              />
              <div className="flex items-center gap-2 mb-2">
                <span className={`text-xs px-2 py-0.5 rounded-md border ${KIND_COLORS[row.kind ?? ""] ?? "bg-slate-700/30 text-slate-300 border-slate-600/30"}`}>
                  {row.kind ?? "memory"}
                </span>
                {row.status && (
                  <span className="text-xs text-slate-500">{row.status}</span>
                )}
                {(row.updated_at || row.created_at) && (
                  <span className="text-xs text-slate-600 ml-auto tabular-nums">
                    {new Date(row.updated_at ?? row.created_at ?? "").toLocaleString()}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-200 font-medium">{row.title ?? "Untitled"}</p>
              {(row.description || row.rationale) && (
                <p className="text-sm text-slate-400 mt-1 leading-relaxed">{row.description ?? row.rationale}</p>
              )}
              {row.resolution_taken && (
                <p className="text-xs text-slate-500 mt-2">Resolution: {row.resolution_taken}</p>
              )}
              {row.source_artifact_id && (
                <p className="text-xs text-slate-600 mt-2">Source: {row.source_artifact_id}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
