"use client";

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import type { Node as NvlNode, Relationship as NvlRelationship } from "@neo4j-nvl/base";

// NVL renders to canvas — client-only.
const InteractiveNvlWrapper = dynamic(
  () => import("@neo4j-nvl/react").then((m) => m.InteractiveNvlWrapper),
  { ssr: false },
);

interface GraphNode {
  id: string;
  label: string;
  kind: string;
  degree: number;
  createdAt: string | null;
}

interface GraphLink {
  source: string;
  target: string;
  type: string;
}

interface NodeDetail {
  id: string;
  label: string;
  kind: string;
  text?: string;
  status?: string;
  confidence?: number;
  sources?: Array<{ id: string; title: string | null; filename: string | null; kind: string }>;
  statedBy?: Array<{ id: string; name: string; status: string | null }>;
  concerns?: Array<{ id: string; name: string; kind: string }>;
  facts?: Array<{ id: string; text: string; confidence: number | null }>;
  owners?: Array<{ id: string; name: string }>;
  resolvesQuestion?: { id: string; text: string } | null;
  recordedBy?: { id: string; name: string } | null;
}

interface GraphExplorerClientProps {
  profileName: string;
  homeHref: string;
}

const KIND_COLORS: Record<string, string> = {
  Person: "#14E5C5", // accent — people are the point
  System: "#5B8DEF",
  Fact: "#94A3B8",
  Gap: "#F59E0B",
  Question: "#A78BFA",
  Document: "#34D399",
  Project: "#F87171",
  KTSession: "#FB923C",
  Memory: "#F472B6", // institutional memory preserved via Baton's Brain
};

const NEUTRAL_COLOR = "#64748b";

export default function GraphExplorerClient({ profileName, homeHref }: GraphExplorerClientProps) {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [links, setLinks] = useState<GraphLink[]>([]);
  const [selectedNode, setSelectedNode] = useState<NodeDetail | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [kindFilter, setKindFilter] = useState<Set<string>>(new Set());
  const [projectFilter, setProjectFilter] = useState("video-delivery");
  const [timeSlider, setTimeSlider] = useState(100);
  const [loading, setLoading] = useState(true);
  const [hovered, setHovered] = useState<{ label: string; kind: string; x: number; y: number } | null>(null);
  const nvlRef = useRef<{ fit?: () => void; resetZoom?: () => void } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchGraph = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (projectFilter) params.set("projectKey", projectFilter);
      params.set("limit", "500");
      const res = await fetch(`/api/graph?${params}`);
      if (res.ok) {
        const data = await res.json();
        setNodes(data.nodes);
        setLinks(data.links);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [projectFilter]);

  useEffect(() => {
    fetchGraph();
  }, [fetchGraph]);

  const handleNodeClick = useCallback(async (node: NvlNode) => {
    setSelectedNodeId(node.id);
    setDrawerOpen(true);
    try {
      const res = await fetch(`/api/graph/node/${node.id}`);
      if (res.ok) {
        const detail = await res.json();
        setSelectedNode(detail);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleHover = useCallback((element: NvlNode | NvlRelationship | undefined, _hit: unknown, event: MouseEvent) => {
    if (element && "caption" in element && !("from" in element)) {
      const n = nodes.find((nd) => nd.id === element.id);
      if (n && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        setHovered({ label: n.label, kind: n.kind, x: event.clientX - rect.left, y: event.clientY - rect.top });
        return;
      }
    }
    setHovered(null);
  }, [nodes]);

  // Filter nodes by kind and time
  const filteredData = useMemo(() => {
    const now = Date.now();
    const cutoff = timeSlider < 100
      ? now - (now - Math.min(...nodes.map((n) => n.createdAt ? new Date(n.createdAt).getTime() : now))) * (timeSlider / 100)
      : Infinity;

    const visibleNodeIds = new Set(
      nodes
        .filter((n) => {
          if (kindFilter.size > 0 && !kindFilter.has(n.kind)) return false;
          if (n.createdAt && new Date(n.createdAt).getTime() > cutoff) return false;
          return true;
        })
        .map((n) => n.id),
    );

    return {
      nodes: visibleNodeIds,
      links: links.filter((l) => visibleNodeIds.has(l.source) && visibleNodeIds.has(l.target)),
    };
  }, [nodes, links, kindFilter, timeSlider]);

  const nvlNodes: NvlNode[] = useMemo(
    () =>
      nodes
        .filter((n) => filteredData.nodes.has(n.id))
        .map((n) => ({
          id: n.id,
          caption: n.label,
          color: KIND_COLORS[n.kind] ?? NEUTRAL_COLOR,
          size: Math.min(46, 16 + Math.max(0, n.degree) * 3),
          selected: n.id === selectedNodeId,
          captionAlign: "bottom" as const,
        })),
    [nodes, filteredData.nodes, selectedNodeId],
  );

  const nvlRels: NvlRelationship[] = useMemo(
    () =>
      filteredData.links.map((l, i) => ({
        id: `${l.source}::${l.type}::${l.target}::${i}`,
        from: l.source,
        to: l.target,
        caption: l.type.replace(/_/g, " ").toLowerCase(),
        color: "#2a3444",
        width: 1.4,
      })),
    [filteredData.links],
  );

  const toggleKind = (kind: string) => {
    setKindFilter((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const allKinds = useMemo(() => [...new Set(nodes.map((n) => n.kind))], [nodes]);
  const visibleCount = nvlNodes.length;
  const visibleLinkCount = nvlRels.length;

  return (
    <div className="relative w-full h-screen overflow-hidden bg-bg-base font-sans">
      {/* Header */}
      <div className="absolute top-0 left-0 right-0 z-20 bg-bg-panel/70 backdrop-blur-md border-b border-white/10">
        <div className="px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href={homeHref} className="text-accent font-semibold tracking-tight">
              Baton
            </Link>
            <span className="text-slate-600">·</span>
            <span className="text-sm text-slate-300">Graph Explorer</span>
          </div>
          <div data-testid="graph-counts" className="flex items-center gap-5 text-xs text-slate-500 tabular-nums">
            <span>{visibleCount} nodes</span>
            <span className="text-slate-700">/</span>
            <span>{visibleLinkCount} relationships</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={fetchGraph}
              className="text-xs px-3 py-1.5 bg-bg-elevated hover:bg-white/10 rounded-md text-slate-300 border border-white/10 transition-colors"
            >
              Refresh
            </button>
            <span className="text-sm text-slate-400">{profileName}</span>
          </div>
        </div>
      </div>

      {/* Filters sidebar */}
      <div
        className="absolute top-[4.25rem] left-4 z-20 bg-bg-panel/80 backdrop-blur-md rounded-xl border border-white/10 shadow-2xl shadow-black/40 px-4 py-4 max-h-[calc(100vh-6rem)] overflow-y-auto"
        style={{ width: "220px" }}
      >
        <div className="space-y-5">
          <div>
            <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Project</label>
            <input
              type="text"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="w-full mt-1.5 px-2.5 py-1.5 bg-bg-elevated text-slate-200 text-sm rounded-md border border-white/10 focus:outline-none focus:ring-1 focus:ring-accent/60"
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Kinds</label>
            <div className="mt-2 space-y-1.5">
              {allKinds.map((kind) => (
                <label key={kind} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={kindFilter.has(kind)}
                    onChange={() => toggleKind(kind)}
                    className="rounded border-white/20 bg-bg-elevated text-accent focus:ring-accent/50"
                  />
                  <span
                    className="w-2.5 h-2.5 rounded-full inline-block ring-1 ring-white/10"
                    style={{ backgroundColor: KIND_COLORS[kind] ?? NEUTRAL_COLOR }}
                  />
                  <span className="group-hover:text-slate-100 transition-colors">{kind}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Timeline</label>
            <input
              type="range"
              min="0"
              max="100"
              value={timeSlider}
              onChange={(e) => setTimeSlider(parseInt(e.target.value, 10))}
              className="w-full mt-2 accent-accent"
            />
            <span className="text-xs text-slate-500 tabular-nums">{timeSlider}%</span>
          </div>
        </div>
      </div>

      {/* Zoom controls */}
      <div className="absolute bottom-6 right-6 z-20 flex flex-col gap-1.5">
        <button
          onClick={() => nvlRef.current?.fit?.()}
          className="w-9 h-9 flex items-center justify-center bg-bg-panel/80 backdrop-blur-md border border-white/10 rounded-lg text-slate-300 hover:text-accent hover:border-accent/40 transition-colors shadow-lg"
          title="Fit graph to view"
        >
          ⤢
        </button>
        <button
          onClick={() => nvlRef.current?.resetZoom?.()}
          className="w-9 h-9 flex items-center justify-center bg-bg-panel/80 backdrop-blur-md border border-white/10 rounded-lg text-slate-300 hover:text-accent hover:border-accent/40 transition-colors shadow-lg"
          title="Reset zoom"
        >
          ⟲
        </button>
      </div>

      {/* Hover tooltip */}
      {hovered && (
        <div
          className="absolute z-30 pointer-events-none bg-bg-elevated border border-white/10 rounded-md px-2.5 py-1.5 shadow-xl text-xs"
          style={{ left: hovered.x + 14, top: hovered.y + 14 }}
        >
          <div className="text-slate-100 font-medium">{hovered.label}</div>
          <div className="text-slate-500">{hovered.kind}</div>
        </div>
      )}

      {/* NVL canvas */}
      <div ref={containerRef} className="absolute inset-0">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="flex flex-col items-center gap-3">
              <div className="w-8 h-8 border-2 border-accent/30 border-t-accent rounded-full animate-spin" />
              <span className="text-sm text-slate-500">Loading graph…</span>
            </div>
          </div>
        ) : nvlNodes.length === 0 ? (
          <div className="flex items-center justify-center h-full text-slate-500 text-sm">
            No nodes match the current filters.
          </div>
        ) : (
          <InteractiveNvlWrapper
            ref={nvlRef as never}
            nodes={nvlNodes}
            rels={nvlRels}
            layout="forceDirected"
            nvlOptions={{
              renderer: "canvas",
              initialZoom: 0.9,
              minZoom: 0.05,
              maxZoom: 6,
            }}
            mouseEventCallbacks={{
              onNodeClick: handleNodeClick,
              onHover: handleHover,
            }}
            style={{ width: "100%", height: "100%" }}
          />
        )}
      </div>

      {/* Legend */}
      <div className="absolute bottom-6 left-4 z-20 bg-bg-panel/80 backdrop-blur-md rounded-xl border border-white/10 shadow-2xl shadow-black/40 px-4 py-3">
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
          {Object.entries(KIND_COLORS).map(([kind, color]) => (
            <div key={kind} className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: color }} />
              {kind}
            </div>
          ))}
        </div>
      </div>

      {/* Detail drawer */}
      {drawerOpen && selectedNode && (
        <div
          className="absolute top-[4.25rem] right-4 z-20 bg-bg-panel/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl shadow-black/40 p-6 overflow-y-auto"
          style={{ width: "380px", maxHeight: "calc(100vh - 6rem)" }}
        >
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-2">
              <span
                className="inline-block w-2.5 h-2.5 rounded-full ring-1 ring-white/10"
                style={{ backgroundColor: KIND_COLORS[selectedNode.kind] ?? NEUTRAL_COLOR }}
              />
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">{selectedNode.kind}</span>
            </div>
            <button
              onClick={() => {
                setDrawerOpen(false);
                setSelectedNodeId(null);
              }}
              className="text-slate-500 hover:text-slate-200 text-lg leading-none transition-colors"
            >
              ×
            </button>
          </div>
          <h2 className="text-lg font-semibold text-slate-100 mb-3">{selectedNode.label}</h2>
          {selectedNode.text && (
            <p className="text-sm text-slate-300 mb-4 leading-relaxed">{selectedNode.text}</p>
          )}
          {selectedNode.confidence !== null && selectedNode.confidence !== undefined && (
            <div className="mb-4">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>Confidence</span>
                <span className="tabular-nums">{(selectedNode.confidence * 100).toFixed(0)}%</span>
              </div>
              <div className="h-1 bg-bg-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-accent rounded-full"
                  style={{ width: `${selectedNode.confidence * 100}%` }}
                />
              </div>
            </div>
          )}
          {selectedNode.sources && selectedNode.sources.length > 0 && (
            <div className="mb-4">
              <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Sources</h3>
              {selectedNode.sources.map((s) => (
                <div key={s.id} className="text-sm text-slate-300">
                  {s.title ?? s.filename} <span className="text-slate-500">({s.kind})</span>
                </div>
              ))}
            </div>
          )}
          {selectedNode.statedBy && selectedNode.statedBy.length > 0 && (
            <div className="mb-4">
              <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Stated By</h3>
              {selectedNode.statedBy.map((p) => (
                <div key={p.id} className="text-sm text-slate-300">
                  {p.name} {p.status && <span className="text-slate-500">({p.status})</span>}
                </div>
              ))}
            </div>
          )}
          {selectedNode.concerns && selectedNode.concerns.length > 0 && (
            <div className="mb-4">
              <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Concerns</h3>
              {selectedNode.concerns.map((c) => (
                <div key={c.id} className="text-sm text-slate-300">
                  {c.name} <span className="text-slate-500">({c.kind})</span>
                </div>
              ))}
            </div>
          )}
          {selectedNode.facts && selectedNode.facts.length > 0 && (
            <div className="mb-4">
              <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                Facts ({selectedNode.facts.length})
              </h3>
              {selectedNode.facts.slice(0, 10).map((f) => (
                <div key={f.id} className="text-sm text-slate-300 mb-1 leading-relaxed">
                  {f.text}
                </div>
              ))}
              {selectedNode.facts.length > 10 && (
                <div className="text-xs text-slate-500">+ {selectedNode.facts.length - 10} more</div>
              )}
            </div>
          )}
          {selectedNode.owners && selectedNode.owners.length > 0 && (
            <div className="mb-4">
              <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Owners</h3>
              {selectedNode.owners.map((o) => (
                <div key={o.id} className="text-sm text-slate-300">{o.name}</div>
              ))}
            </div>
          )}
          {selectedNode.kind === "Memory" && (
            <div className="mb-4 space-y-3">
              <p className="text-xs text-pink-400/80">
                Preserved in Baton&apos;s Brain — institutional memory that would otherwise have left with this answer.
              </p>
              {selectedNode.resolvesQuestion && (
                <div>
                  <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Resolves</h3>
                  <div className="text-sm text-slate-300">{selectedNode.resolvesQuestion.text}</div>
                </div>
              )}
              {selectedNode.recordedBy && (
                <div>
                  <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Recorded By</h3>
                  <div className="text-sm text-slate-300">{selectedNode.recordedBy.name}</div>
                </div>
              )}
              <a href="/brain" className="text-xs text-accent hover:underline inline-block">
                View in Baton&apos;s Brain →
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
