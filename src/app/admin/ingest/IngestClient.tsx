"use client";

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false });

interface StageEvent {
  docId: string;
  stage: string;
  detail: string;
  counts?: { facts?: number; entities?: number; chunks?: number };
}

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

const KIND_COLORS: Record<string, string> = {
  Person: "#2dd4bf",
  System: "#3b82f6",
  Fact: "#a8a29e",
  Gap: "#fbbf24",
  Question: "#a855f7",
  Document: "#22c55e",
  Project: "#f87171",
  KTSession: "#fb923c",
};

export default function IngestClient() {
  const [events, setEvents] = useState<StageEvent[]>([]);
  const [uploading, setUploading] = useState(false);
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [links, setLinks] = useState<GraphLink[]>([]);
  const [glowNodeIds, setGlowNodeIds] = useState<Set<string>>(new Set());
  const [replaying, setReplaying] = useState(false);
  const [allowReset, setAllowReset] = useState(false);
  const lastFetchRef = useRef<string>(new Date(0).toISOString());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const fgRef = useRef<any>(null);

  const fetchGraph = useCallback(async (useSince = false) => {
    try {
      const params = new URLSearchParams({ limit: "500" });
      if (useSince) params.set("since", lastFetchRef.current);
      const res = await fetch(`/api/graph?${params}`);
      if (res.ok) {
        const data = await res.json();
        if (useSince && data.nodes.length > 0) {
          // Incremental: add new nodes, glow them in
          setNodes((prev) => {
            const existing = new Map(prev.map((n) => [n.id, n]));
            for (const n of data.nodes) existing.set(n.id, n);
            return Array.from(existing.values());
          });
          setLinks((prev) => {
            const existing = new Set(prev.map((l) => `${l.source}|${l.target}|${l.type}`));
            for (const l of data.links) {
              const key = `${l.source}|${l.target}|${l.type}`;
              if (!existing.has(key)) {
                existing.add(key);
                prev.push(l);
              }
            }
            return [...prev];
          });
          // Glow new nodes
          const newIds = new Set<string>(data.nodes.map((n: GraphNode) => n.id));
          setGlowNodeIds(newIds);
          setTimeout(() => setGlowNodeIds(new Set()), 3000);
        } else {
          setNodes(data.nodes);
          setLinks(data.links);
        }
        lastFetchRef.current = new Date().toISOString();
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchGraph();
    // Check if reset is allowed (for replay button)
    fetch("/api/seed/reset", { method: "HEAD" }).then((res) => {
      setAllowReset(res.status !== 403);
    }).catch(() => {});
  }, [fetchGraph]);

  const handleFile = useCallback(
    async (file: File) => {
      setUploading(true);
      setEvents([]);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("projectId", "video-delivery");

      try {
        const res = await fetch("/api/ingest", { method: "POST", body: formData });
        if (!res.ok || !res.body) {
          setEvents((prev) => [
            ...prev,
            { docId: "error", stage: "error", detail: `Upload failed: ${res.status}` },
          ]);
          setUploading(false);
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let upsertCount = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (line.startsWith("data: ")) {
              try {
                const event = JSON.parse(line.slice(6)) as StageEvent;
                setEvents((prev) => [...prev, event]);
                if (event.stage === "upsert") {
                  upsertCount++;
                  // Batch-refetch every ~300ms (every 3rd upsert event)
                  if (upsertCount % 3 === 0) {
                    fetchGraph(true);
                  }
                }
                if (event.stage === "done") {
                  fetchGraph(true);
                }
              } catch {
                // skip
              }
            }
          }
        }
      } catch (e) {
        setEvents((prev) => [
          ...prev,
          { docId: "error", stage: "error", detail: (e as Error).message },
        ]);
      } finally {
        setUploading(false);
      }
    },
    [fetchGraph],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile],
  );

  // Replay button: re-animate existing graph from createdAt order
  const handleReplay = useCallback(async () => {
    if (replaying) return;
    setReplaying(true);

    // Fetch all nodes
    const res = await fetch("/api/graph?limit=500");
    if (!res.ok) {
      setReplaying(false);
      return;
    }
    const data = await res.json();
    const allNodes: GraphNode[] = data.nodes;
    const allLinks: GraphLink[] = data.links;

    // Sort by createdAt
    const sorted = [...allNodes].sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return ta - tb;
    });

    // Clear and staggered reveal
    setNodes([]);
    setLinks([]);
    const batchSize = Math.max(1, Math.ceil(sorted.length / 20));
    for (let i = 0; i < sorted.length; i += batchSize) {
      const batch = sorted.slice(i, i + batchSize);
      const batchIds = new Set(batch.map((n) => n.id));
      setNodes((prev) => [...prev, ...batch]);
      setLinks((prev) => [
        ...prev,
        ...allLinks.filter((l) => batchIds.has(l.source) && prev.every((p) => !(p.source === l.source && p.target === l.target && p.type === l.type))),
      ]);
      setGlowNodeIds(new Set(batch.map((n) => n.id)));
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    setGlowNodeIds(new Set());
    setReplaying(false);
  }, [replaying]);

  const stageColor = (stage: string) => {
    switch (stage) {
      case "done": return "text-emerald-400";
      case "error": return "text-red-400";
      case "warning": return "text-amber-400";
      case "extract": return "text-blue-400";
      case "upsert": return "text-purple-400";
      default: return "text-zinc-400";
    }
  };

  const graphData = useMemo(() => ({
    nodes: nodes.map((n) => ({ ...n, val: Math.max(1, n.degree ?? 1) })),
    links,
  }), [nodes, links]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-7xl px-6 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold mb-2">Ingest Documents</h1>
            <p className="text-zinc-400">Drop a markdown file to extract knowledge into the graph.</p>
          </div>
          {allowReset && (
            <button
              onClick={handleReplay}
              disabled={replaying}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded text-sm text-zinc-300 disabled:opacity-50"
            >
              {replaying ? "Replaying..." : "Replay Ingestion"}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: upload + stage log */}
          <div className="space-y-4">
            <div
              onDrop={onDrop}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-12 text-center cursor-pointer transition-colors ${
                dragOver ? "border-blue-500 bg-blue-950/20" : "border-zinc-700 hover:border-zinc-500"
              }`}
            >
              <p className="text-zinc-400">
                {uploading ? "Processing..." : "Drop a .md file here or click to browse"}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,text/markdown"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                }}
              />
            </div>

            <div className="bg-zinc-900 rounded-lg p-4 min-h-[300px] max-h-[500px] overflow-y-auto">
              <h3 className="text-sm font-semibold text-zinc-300 mb-2">Stage Log</h3>
              {events.length === 0 ? (
                <p className="text-zinc-600 text-sm">No events yet.</p>
              ) : (
                <div className="space-y-1 font-mono text-xs">
                  {events.map((event, i) => (
                    <div key={i} className="flex gap-2">
                      <span className={`font-bold ${stageColor(event.stage)}`}>
                        [{event.stage}]
                      </span>
                      <span className="text-zinc-300">{event.detail}</span>
                      {event.counts?.facts !== undefined && (
                        <span className="text-zinc-500">({event.counts.facts} facts)</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: live graph canvas */}
          <div className="bg-zinc-900 rounded-lg p-4 min-h-[400px]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-zinc-300">Graph Preview</h3>
              <span className="text-xs text-zinc-500 bg-zinc-800 px-2 py-1 rounded">
                {nodes.length} nodes
              </span>
            </div>
            <div style={{ height: "400px" }}>
              {nodes.length === 0 ? (
                <div className="flex items-center justify-center h-full text-zinc-600 text-sm">
                  No nodes yet. Upload a document to see the graph grow.
                </div>
              ) : (
                <ForceGraph2D
                  ref={fgRef}
                  graphData={graphData}
                  nodeLabel="label"
                  nodeColor={(node: any) => {
                    const base = KIND_COLORS[node.kind] ?? "#a1a1aa";
                    return glowNodeIds.has(node.id) ? "#fbbf24" : base;
                  }}
                  nodeVal={(node: any) => Math.max(2, node.degree ?? 1)}
                  nodeRelSize={4}
                  linkColor={() => "#3f3f46"}
                  linkWidth={0.5}
                  width={600}
                  height={400}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
