"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import type { Profile } from "@/lib/appdata/port";
import VoiceInput from "./VoiceInput";
import { TtsQueue } from "@/lib/voice/tts-queue";
import { useTableChanges } from "@/lib/realtime/useTableChanges";

interface SessionRow {
  id: string;
  title: string;
  kind: string;
  status: string;
  giver_user_id: string;
  project_key: string;
  held_at: string;
  giver_name?: string;
}

interface CapturedFact {
  id: string;
  text: string;
  verbatimQuote: string;
}

interface Turn {
  id: string;
  session_id: string;
  speaker: string;
  text: string;
  created_at: string;
  candidate_id?: string | null;
  candidate_type?: string | null;
  askerName?: string;
  contradictionSourceText?: string;
  facts?: CapturedFact[];
  factsExpanded?: boolean;
}

interface GraphData {
  nodes: Array<{ id: string; label: string; kind: string; degree: number; createdAt?: string | null }>;
  links: Array<{ source: string; target: string; type: string }>;
}

interface SessionSummary {
  factsCaptured: Array<{ id: string; text: string; quote: string; flagged?: boolean }>;
  gapsFilled: number;
  coverageDelta: number;
}

interface InterviewClientProps {
  profile: Profile;
  daysLeft: number | null;
}

const KIND_COLORS: Record<string, string> = {
  Person: "#14E5C5",
  System: "#3b82f6",
  Fact: "#94a3b8",
  Document: "#22c55e",
  Gap: "#f59e0b",
  Question: "#a855f7",
  KTSession: "#ec4899",
  Project: "#14E5C5",
};

interface MeetingBotStatus {
  id: string;
  status: string;
  botName: string;
}

export function InterviewClient({ profile, daysLeft }: InterviewClientProps) {
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [meetingModalOpen, setMeetingModalOpen] = useState(false);
  const [meetingUrl, setMeetingUrl] = useState("");
  const [meetingEstimate, setMeetingEstimate] = useState<number | null>(null);
  const [meetingBot, setMeetingBot] = useState<MeetingBotStatus | null>(null);
  const [meetingError, setMeetingError] = useState<string | null>(null);
  const [meetingBusy, setMeetingBusy] = useState(false);
  const [activeSession, setActiveSession] = useState<SessionRow | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [graphData, setGraphData] = useState<GraphData>({ nodes: [], links: [] });
  const [gapCount, setGapCount] = useState(0);
  const [coveragePct, setCoveragePct] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [flagging, setFlagging] = useState<string | null>(null);
  const [digest, setDigest] = useState<{ totalCount: number; askerCount: number; groups: any[]; hasQuestions: boolean } | null>(null);
  const [muted, setMuted] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [autoSendCountdown, setAutoSendCountdown] = useState<number | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const ttsQueueRef = useRef<TtsQueue | null>(null);
  const autoSendTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    loadSessions();
    loadDigest();
    loadStats("video-delivery");
    // Initialize TTS queue
    ttsQueueRef.current = new TtsQueue();
    // Load mute state from localStorage (persists per session per D9)
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("baton-tts-muted");
      if (stored === "true") {
        setMuted(true);
        ttsQueueRef.current?.setMuted(true);
      }
    }
  }, []);

  const loadDigest = async () => {
    try {
      const res = await fetch("/api/escalations/digest");
      if (res.ok) {
        const data = await res.json();
        setDigest(data.digest ?? null);
        setQueuedCount(data.digest?.totalCount ?? 0);
      }
    } catch {
      // ignore
    }
  };

  // Realtime path (spec item 3 — "questions" table, Marcus's queue
  // updates live). No-op unless NEXT_PUBLIC_REALTIME_BACKEND=butterbase;
  // `loadDigest`'s own initial call above + admin/reassign flows cover the
  // default poll-free case since this page doesn't poll `questions` today.
  useTableChanges<{ id: string; routed_to_user_id: string | null; status: string }>(
    "questions",
    () => {
      loadDigest();
    },
    { filter: (row) => row.routed_to_user_id === profile.user_id },
  );

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [turns, streamingText]);

  const loadSessions = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sessions");
      if (!res.ok) return;
      const data = await res.json();
      setSessions(data.sessions ?? []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  const createSession = async () => {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `KT session \u2014 ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}`,
          kind: "live",
          giverUserId: profile.user_id,
          projectKey: "video-delivery",
        }),
      });
      if (!res.ok) {
        setError(`Could not create session (${res.status})`);
        return;
      }
      const data = await res.json();
      await loadSessions();
      if (data.session) openSession(data.session);
    } catch {
      setError("Network error creating session");
    } finally {
      setCreating(false);
    }
  };

  const requestMeetingEstimate = async () => {
    if (!meetingUrl.trim()) return;
    setMeetingBusy(true);
    setMeetingError(null);
    try {
      const res = await fetch("/api/meetings/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingUrl: meetingUrl.trim(), confirm: false }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMeetingError(data.error ?? "Could not reach the meeting bot service");
        return;
      }
      setMeetingEstimate(data.estimateUsd);
    } catch {
      setMeetingError("Network error requesting estimate");
    } finally {
      setMeetingBusy(false);
    }
  };

  const confirmStartMeeting = async () => {
    setMeetingBusy(true);
    setMeetingError(null);
    try {
      const res = await fetch("/api/meetings/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingUrl: meetingUrl.trim(), confirm: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMeetingError(data.error ?? "Could not start the meeting bot");
        return;
      }
      setMeetingBot({ id: data.bot.id, status: data.bot.status, botName: data.bot.botName });
      setMeetingModalOpen(false);
    } catch {
      setMeetingError("Network error starting the bot");
    } finally {
      setMeetingBusy(false);
    }
  };

  // Poll bot status every 15s while a bot is active and not yet terminal.
  useEffect(() => {
    if (!meetingBot || meetingBot.status === "done" || meetingBot.status === "fatal") return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/meetings/${meetingBot.id}`);
        if (!res.ok) return;
        const data = await res.json();
        setMeetingBot((prev) => (prev ? { ...prev, status: data.bot.status } : prev));
      } catch {
        // ignore transient poll failures
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [meetingBot]);

  const loadStats = useCallback(async (_projectKey: string) => {
    try {
      const [gapRes, escRes] = await Promise.all([
        fetch(`/api/graph?limit=800`),
        fetch(`/api/escalations?assignee=me`),
      ]);
      if (gapRes.ok) {
        const gdata = await gapRes.json();
        setGraphData({ nodes: gdata.nodes ?? [], links: gdata.links ?? [] });
        const gaps = (gdata.nodes ?? []).filter((n: any) => n.kind === "Gap");
        const filled = gaps.filter((g: any) => g.status === "filled").length;
        setGapCount(gaps.length - filled);
        setCoveragePct(gaps.length > 0 ? Math.round((filled / gaps.length) * 100) : 0);
      }
      if (escRes.ok) {
        const edata = await escRes.json();
        setQueuedCount(edata.questions?.length ?? edata.escalations?.length ?? 0);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadGraph = useCallback(async (sessionId: string) => {
    try {
      const res = await fetch(`/api/graph?sessionId=${encodeURIComponent(sessionId)}`);
      if (!res.ok) return;
      const data = await res.json();
      const nodes = data.nodes ?? [];
      if (nodes.length >= 3) {
        setGraphData({ nodes, links: data.links ?? [] });
        return;
      }
      const fullRes = await fetch(`/api/graph?limit=800`);
      if (!fullRes.ok) return;
      const full = await fullRes.json();
      setGraphData({ nodes: full.nodes ?? [], links: full.links ?? [] });
    } catch {
      // ignore
    }
  }, []);

  async function openSession(session: SessionRow) {
    setActiveSession(session);
    setTurns([]);
    setStreamingText("");
    setError(null);
    setSummary(null);
    try {
      const res = await fetch(`/api/sessions/${session.id}`);
      if (!res.ok) return;
      const data = await res.json();
      setTurns(data.turns ?? []);
      await loadGraph(session.id);
      await loadStats(session.project_key);
    } catch {
      // ignore
    }
  }

  async function startSession(session: SessionRow) {
    setStreaming(true);
    setStreamingText("");
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${session.id}/start`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? `Failed to start (${res.status})`);
        setStreaming(false);
        return;
      }
      if (!res.body) {
        setStreaming(false);
        return;
      }

      await consumeStream(res, session);
      setActiveSession({ ...session, status: "active" });
      setSessions((prev) =>
        prev.map((s) => (s.id === session.id ? { ...s, status: "active" } : s)),
      );
      await loadGraph(session.id);
      await loadStats(session.project_key);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setStreaming(false);
    }
  }

  async function consumeStream(res: Response, session: SessionRow) {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    const pendingExpertTurnId: string | null = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data: ")) {
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === "token") {
              fullText += event.text;
              setStreamingText(fullText);
            } else if (event.type === "final") {
              setTurns((prev) => [
                ...prev,
                {
                  id: event.turnId,
                  session_id: session.id,
                  speaker: "agent",
                  text: event.text,
                  created_at: new Date().toISOString(),
                  candidate_type: event.candidateType,
                  askerName: event.askerName,
                  contradictionSourceText: event.contradictionSourceText,
                },
              ]);
              setStreamingText("");
              fullText = "";
              // TTS: agent speaks its turn aloud (D9) — captions already rendered
              void playTts(event.text, event.turnId);
            } else if (event.type === "facts") {
              // Attach "+N facts captured" chip to the expert turn
              const factList: CapturedFact[] = event.facts ?? [];
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === event.turnId ? { ...t, facts: factList, factsExpanded: false } : t,
                ),
              );
              // Refresh graph + stats so the panel glows the new nodes in
              void loadGraph(session.id);
              void loadStats(session.project_key);
            } else if (event.type === "warning") {
              // Non-fatal extraction warning — surface subtly
              console.warn("[interview] extraction warning:", event.detail);
            } else if (event.type === "error") {
              setError(event.error);
            }
          } catch {
            // skip
          }
        }
      }
      void pendingExpertTurnId;
    }
  }

  async function sendMessage() {
    if (!activeSession || !input.trim() || streaming) return;
    const text = input.trim();
    setInput("");

    const expertTurn: Turn = {
      id: `temp-${Date.now()}`,
      session_id: activeSession.id,
      speaker: "expert",
      text,
      created_at: new Date().toISOString(),
    };
    setTurns((prev) => [...prev, expertTurn]);

    setStreaming(true);
    setStreamingText("");
    setError(null);

    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/turns`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? `Failed (${res.status})`);
        setStreaming(false);
        return;
      }
      if (!res.body) {
        setStreaming(false);
        return;
      }
      await consumeStream(res, activeSession);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setStreaming(false);
    }
  }

  function toggleMute() {
    const newMuted = !muted;
    setMuted(newMuted);
    ttsQueueRef.current?.setMuted(newMuted);
    if (typeof window !== "undefined") {
      localStorage.setItem("baton-tts-muted", String(newMuted));
    }
  }

  async function playTts(text: string, turnId: string) {
    if (muted || !ttsQueueRef.current) return;
    try {
      const res = await fetch("/api/voice/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        const audioBuffer = await res.arrayBuffer();
        ttsQueueRef.current.enqueue({ id: turnId, text, audioBuffer });
      }
      // TTS failure → captions stand alone, no error surfaced (D9)
    } catch {
      // TTS failure → captions stand alone, no error surfaced (D9)
    }
  }

  function handleVoiceTranscript(text: string) {
    setInput(text);
    setInterimTranscript("");
    // 1.5s editable beat before auto-send (D9)
    setAutoSendCountdown(15);
    if (autoSendTimerRef.current) clearInterval(autoSendTimerRef.current);
    autoSendTimerRef.current = setInterval(() => {
      setAutoSendCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          // Auto-send
          if (autoSendTimerRef.current) clearInterval(autoSendTimerRef.current);
          setAutoSendCountdown(null);
          // Send after the beat — use a microtask to ensure input is set
          setTimeout(() => sendMessage(), 0);
          return null;
        }
        return prev - 1;
      });
    }, 100);
  }

  function cancelAutoSend() {
    if (autoSendTimerRef.current) {
      clearInterval(autoSendTimerRef.current);
      autoSendTimerRef.current = null;
    }
    setAutoSendCountdown(null);
  }

  async function startDigestSession() {
    setStreaming(true);
    setError(null);
    try {
      const res = await fetch("/api/escalations/digest", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? `Failed to create digest (${res.status})`);
        setStreaming(false);
        return;
      }
      const data = await res.json();
      const newSession = data.session;
      // Start the digest session immediately
      const startRes = await fetch(`/api/sessions/${newSession.id}/start`, { method: "POST" });
      if (startRes.ok) {
        await consumeStream(startRes, newSession);
      }
      setActiveSession({ ...newSession, status: "active" });
      setSessions((prev) => [...prev, { ...newSession, status: "active" }]);
      await loadGraph(newSession.id);
      await loadStats(newSession.project_key);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setStreaming(false);
    }
  }

  async function endSession() {
    if (!activeSession) return;
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/end`, { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        setSummary(data.summary ?? null);
        setActiveSession({ ...activeSession, status: "processed" });
        setSessions((prev) =>
          prev.map((s) => (s.id === activeSession.id ? { ...s, status: "processed" } : s)),
        );
        await loadStats(activeSession.project_key);
      }
    } catch {
      // ignore
    }
  }

  async function toggleFlag(factId: string) {
    if (!activeSession) return;
    setFlagging(factId);
    try {
      const res = await fetch(
        `/api/sessions/${activeSession.id}/facts/${factId}/flag`,
        { method: "POST" },
      );
      if (res.ok) {
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                factsCaptured: prev.factsCaptured.map((f) =>
                  f.id === factId ? { ...f, flagged: true } : f,
                ),
              }
            : prev,
        );
      }
    } catch {
      // ignore
    } finally {
      setFlagging(null);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  if (loading) {
    return <p className="text-slate-500 text-sm">Loading sessions...</p>;
  }

  // Graph panel node positions (deterministic by id hash)
  const nodePositions = new Map<string, { x: number; y: number }>();
  graphData.nodes.forEach((n, i) => {
    const angle = (i * 137.5) % 360;
    const radius = 60 + (i % 3) * 30;
    nodePositions.set(n.id, {
      x: 150 + radius * Math.cos((angle * Math.PI) / 180),
      y: 130 + radius * Math.sin((angle * Math.PI) / 180),
    });
  });
  const now = Date.now();
  const recentNodeIds = new Set(
    graphData.nodes
      .filter((n) => {
        if (!n.createdAt) return false;
        const t = new Date(n.createdAt).getTime();
        return now - t < 60000;
      })
      .map((n) => n.id),
  );

  return (
    <div className="flex gap-6">
      {/* Session list */}
      <div className="w-64 shrink-0">
        <button
          onClick={() => { setMeetingModalOpen(true); setMeetingError(null); setMeetingEstimate(null); }}
          className="w-full mb-3 px-3 py-2 text-xs font-medium bg-gradient-to-r from-emerald-700/60 to-teal-700/60 hover:from-emerald-600/60 hover:to-teal-600/60 border border-emerald-600/50 text-emerald-100 rounded-lg transition-colors flex items-center justify-center gap-1.5"
        >
          🎥 Start meeting with AI agent
        </button>
        {meetingBot && (
          <div className="mb-3 px-2 py-1.5 rounded-lg border border-emerald-700/50 bg-emerald-950/30 text-[11px] text-emerald-300 flex items-center justify-between">
            <span>{meetingBot.botName}</span>
            <span className="px-1.5 py-0.5 rounded-full bg-emerald-900/60 border border-emerald-700/50">{meetingBot.status}</span>
          </div>
        )}
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-300">Sessions</h2>
          <button
            onClick={createSession}
            disabled={creating}
            className="text-xs px-2.5 py-1 rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-medium transition-colors"
          >
            {creating ? "Creating\u2026" : "+ New"}
          </button>
        </div>
        {sessions.length === 0 ? (
          <p className="text-slate-500 text-xs">No sessions yet &mdash; start one with &ldquo;+ New&rdquo;.</p>
        ) : (
          <div className="space-y-2">
            {sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => openSession(s)}
                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                  activeSession?.id === s.id
                    ? "border-cyan-500/50 bg-cyan-500/10"
                    : "border-slate-700 hover:border-slate-600"
                }`}
              >
                <div className="text-sm font-medium text-slate-200 truncate">{s.title}</div>
                <div className="flex items-center gap-2 mt-1">
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded ${
                      s.status === "scheduled"
                        ? "bg-slate-700 text-slate-300"
                        : s.status === "active"
                          ? "bg-green-900/50 text-green-300"
                          : "bg-blue-900/50 text-blue-300"
                    }`}
                  >
                    {s.status}
                  </span>
                  <span className="text-xs text-slate-500">{s.kind}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Transcript + input (left 55%) */}
      <div className="flex-1 min-w-0">
        {/* Digest hero card (D8.3) — shown when no session is active and there are queued questions */}
        {!activeSession && digest && digest.hasQuestions && (
          <div className="mb-6 p-5 rounded-xl border border-cyan-700/50 bg-gradient-to-br from-cyan-900/40 to-slate-900/60">
            <h2 className="text-lg font-semibold text-cyan-200">
              While you were away — {digest.totalCount} question{digest.totalCount > 1 ? "s" : ""} from your teammates
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              {digest.askerCount} asker{digest.askerCount > 1 ? "s" : ""}, grouped below. Answer them in a quick session.
            </p>
            <div className="mt-3 space-y-2">
              {digest.groups.map((g: any) => (
                <div key={g.askerUserId} className="flex items-center gap-3 p-2 rounded-lg bg-slate-800/50">
                  <div className="w-8 h-8 rounded-full bg-cyan-700 flex items-center justify-center text-white text-xs font-bold">
                    {g.askerName.split(" ").map((p: string) => p[0]).join("").slice(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-200">{g.askerName}</p>
                    <p className="text-xs text-slate-500">{g.questionCount} question{g.questionCount > 1 ? "s" : ""}</p>
                  </div>
                </div>
              ))}
            </div>
            <button
              onClick={startDigestSession}
              disabled={streaming}
              className="mt-4 px-4 py-2 text-sm font-medium bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg transition-colors"
            >
              Answer in a quick session
            </button>
          </div>
        )}

        {activeSession ? (
          <>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-100">{activeSession.title}</h2>
                <div className="flex items-center gap-3 mt-0.5">
                  <span className="text-xs text-slate-500">{activeSession.project_key}</span>
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded ${
                      activeSession.status === "scheduled"
                        ? "bg-slate-700 text-slate-300"
                        : activeSession.status === "active"
                          ? "bg-green-900/50 text-green-300"
                          : "bg-blue-900/50 text-blue-300"
                    }`}
                  >
                    {activeSession.status}
                  </span>
                </div>
              </div>
              {activeSession.status === "scheduled" && (
                <button
                  onClick={() => startSession(activeSession)}
                  disabled={streaming}
                  className="px-4 py-2 text-sm font-medium bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg transition-colors"
                >
                  Start Session
                </button>
              )}
              {activeSession.status === "active" && (
                <button
                  onClick={endSession}
                  disabled={streaming}
                  className="px-4 py-2 text-sm font-medium border border-slate-600 hover:border-slate-500 text-slate-300 rounded-lg transition-colors"
                >
                  End Session
                </button>
              )}
            </div>

            <div
              ref={transcriptRef}
              className="h-[400px] overflow-y-auto border border-slate-700 rounded-lg p-4 space-y-3 bg-slate-900/50"
            >
              {turns.length === 0 && !streaming && (
                <p className="text-slate-500 text-sm text-center mt-8">
                  {activeSession.status === "scheduled"
                    ? "Press Start Session to begin the interview."
                    : "No messages yet."}
                </p>
              )}
              {turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex flex-col ${turn.speaker === "expert" ? "items-end" : "items-start"}`}
                >
                  {turn.speaker === "agent" && turn.candidate_type === "contradiction" && (
                    <span className="mb-1 text-xs px-2 py-0.5 rounded-full bg-amber-900/60 text-amber-300 border border-amber-700/50">
                      ⚡ contradiction
                    </span>
                  )}
                  {turn.speaker === "agent" && turn.candidate_type === "escalation" && turn.askerName && (
                    <span className="mb-1 text-xs px-2 py-0.5 rounded-full bg-purple-900/60 text-purple-300 border border-purple-700/50">
                      from {turn.askerName}
                    </span>
                  )}
                  <div
                    className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${
                      turn.speaker === "expert"
                        ? "bg-cyan-600/20 border border-cyan-600/30 text-slate-100"
                        : "bg-slate-800 border border-slate-700 text-slate-200"
                    }`}
                  >
                    {turn.text}
                  </div>
                  {turn.speaker === "expert" && turn.facts && turn.facts.length > 0 && (
                    <div className="mt-1 max-w-[80%] w-full">
                      <button
                        onClick={() =>
                          setTurns((prev) =>
                            prev.map((t) =>
                              t.id === turn.id ? { ...t, factsExpanded: !t.factsExpanded } : t,
                            ),
                          )
                        }
                        className="text-xs px-2 py-1 rounded-full bg-cyan-900/40 text-cyan-300 border border-cyan-700/50 hover:bg-cyan-900/60 transition-colors"
                      >
                        +{turn.facts.length} facts captured {turn.factsExpanded ? "▾" : "▸"}
                      </button>
                      {turn.factsExpanded && (
                        <div className="mt-1 space-y-1 text-xs text-slate-400 border border-slate-700 rounded p-2 bg-slate-900/70">
                          {turn.facts.map((f) => (
                            <div key={f.id}>
                              <div className="text-slate-200">{f.text}</div>
                              <div className="text-slate-500 italic">&ldquo;{f.verbatimQuote}&rdquo;</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {streaming && !streamingText && (
                <div className="flex justify-start">
                  <div className="rounded-lg px-3 py-2 text-sm bg-slate-800 border border-slate-700 text-slate-500 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: "0ms" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: "150ms" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce" style={{ animationDelay: "300ms" }} />
                  </div>
                </div>
              )}
              {streaming && streamingText && (
                <div className="flex justify-start">
                  <div className="max-w-[80%] rounded-lg px-3 py-2 text-sm bg-slate-800 border border-slate-700 text-slate-200">
                    {streamingText}
                    <span className="inline-block w-1.5 h-4 ml-1 bg-cyan-400 animate-pulse" />
                  </div>
                </div>
              )}
            </div>

            {activeSession.status === "active" && (
              <div className="mt-4">
                {interimTranscript && (
                  <p className="text-xs text-slate-500 italic mb-1">{interimTranscript}</p>
                )}
                {autoSendCountdown !== null && (
                  <div className="flex items-center gap-2 mb-1 text-xs text-cyan-400">
                    <span>Auto-send in {Math.ceil(autoSendCountdown / 10)}s...</span>
                    <button onClick={cancelAutoSend} className="underline hover:text-cyan-300">cancel</button>
                  </div>
                )}
                <div className="flex gap-2 items-center">
                  <VoiceInput
                    onTranscript={handleVoiceTranscript}
                    onInterimTranscript={setInterimTranscript}
                    disabled={streaming}
                  />
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      cancelAutoSend(); // typing cancels the countdown
                    }}
                    onKeyDown={handleKeyDown}
                    disabled={streaming}
                    placeholder="Type your message..."
                    className="flex-1 px-4 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-100 text-sm focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    onClick={toggleMute}
                    title={muted ? "Unmute TTS" : "Mute TTS"}
                    className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors ${
                      muted ? "bg-slate-700 text-slate-400" : "bg-cyan-900/50 text-cyan-300"
                    }`}
                  >
                    {muted ? (
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M7 9v6h4l5 5V4l-5 5H7z" />
                        <path d="M19 12l3 3m-3 0l3-3" stroke="currentColor" strokeWidth="2" fill="none" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M7 9v6h4l5 5V4l-5 5H7z" />
                        <path d="M16 8a5 5 0 0 1 0 8" stroke="currentColor" strokeWidth="2" fill="none" />
                      </svg>
                    )}
                  </button>
                  <button
                    onClick={sendMessage}
                    disabled={streaming || !input.trim()}
                    className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors"
                  >
                    Send
                  </button>
                </div>
              </div>
            )}

            {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
          </>
        ) : (
          <div className="rounded-xl border border-slate-700/80 bg-slate-900/40 p-6">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-xl font-semibold text-white">
                  {profile.name.split(" ")[0]}&rsquo;s handover
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  The agent interviews you against the graph&rsquo;s open gaps &mdash; every answer becomes
                  facts with provenance, live.
                </p>
              </div>
              {daysLeft !== null && (
                <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs text-amber-300">
                  {daysLeft} days left
                </span>
              )}
            </div>
            <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
                <div className="text-2xl font-semibold text-amber-300">{gapCount}</div>
                <div className="text-xs text-slate-500 mt-1">Open knowledge gaps</div>
              </div>
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
                <div className="text-2xl font-semibold text-teal-300">{coveragePct}%</div>
                <div className="text-xs text-slate-500 mt-1">Handover coverage</div>
              </div>
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
                <div className="text-2xl font-semibold text-sky-300">{graphData.nodes.length}</div>
                <div className="text-xs text-slate-500 mt-1">Graph nodes</div>
              </div>
              <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
                <div className="text-2xl font-semibold text-fuchsia-300">{queuedCount}</div>
                <div className="text-xs text-slate-500 mt-1">Questions waiting for you</div>
              </div>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={createSession}
                disabled={creating}
                className="px-4 py-2 text-sm font-medium bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg transition-colors"
              >
                {creating ? "Creating\u2026" : "Start a KT session"}
              </button>
              <span className="text-xs text-slate-500">or pick one from the left</span>
            </div>
          </div>
        )}
      </div>

      {/* Live graph panel (right 45%) */}
      {activeSession && (
        <div className="w-[340px] shrink-0 space-y-3">
          {daysLeft !== null && (
            <div className="rounded-lg border border-amber-500/40 bg-gradient-to-br from-amber-500/15 to-slate-900/60 p-3 flex items-center gap-3">
              <span className="text-4xl font-bold text-amber-300 leading-none">{daysLeft}</span>
              <div className="text-xs text-amber-200/80 leading-tight">
                days until your last day<br />
                <span className="text-slate-400">every session closes the gap</span>
              </div>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-2">
              <div className="text-lg font-semibold text-amber-400">{gapCount}</div>
              <div className="text-[10px] text-slate-500">open gaps</div>
            </div>
            <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-2">
              <div className="text-lg font-semibold text-teal-300">{coveragePct}%</div>
              <div className="text-[10px] text-slate-500">coverage</div>
            </div>
            <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-2">
              <div className="text-lg font-semibold text-fuchsia-300">{queuedCount}</div>
              <div className="text-[10px] text-slate-500">waiting on you</div>
            </div>
          </div>
          <div className="border border-slate-700 rounded-lg p-3 bg-slate-900/50">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-300">Knowledge graph</h3>
              <span className="text-[10px] text-slate-500">Neo4j Aura · live</span>
            </div>
            <div className="text-xs text-slate-500 mb-1" data-testid="graph-node-count">
              {graphData.nodes.length} nodes · {graphData.links.length} edges
            </div>
            <div className="flex flex-wrap gap-1 mb-2">
              {Object.entries(
                graphData.nodes.reduce<Record<string, number>>((acc, n) => {
                  acc[n.kind] = (acc[n.kind] ?? 0) + 1;
                  return acc;
                }, {}),
              ).map(([kind, count]) => (
                <span
                  key={kind}
                  className="text-[10px] px-1.5 py-0.5 rounded-full border border-slate-700 bg-slate-950/60"
                  style={{ color: KIND_COLORS[kind] ?? "#94a3b8" }}
                >
                  {count} {kind}{count !== 1 ? "s" : ""}
                </span>
              ))}
            </div>
            <svg viewBox="0 0 300 260" className="w-full h-[260px] border border-slate-800 rounded bg-slate-950/60">
              {graphData.links.map((l, i) => {
                const a = nodePositions.get(l.source);
                const b = nodePositions.get(l.target);
                if (!a || !b) return null;
                return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#334155" strokeWidth={0.5} />;
              })}
              {graphData.nodes.map((n, i) => {
                const p = nodePositions.get(n.id);
                if (!p) return null;
                const color = KIND_COLORS[n.kind] ?? "#64748b";
                const isRecent = recentNodeIds.has(n.id);
                const r = Math.max(3, Math.min(8, 3 + (n.degree ?? 0) * 0.5));
                return (
                  <g key={n.id}>
                    {isRecent && <circle cx={p.x} cy={p.y} r={r + 5} fill={color} opacity={0.25} className="animate-pulse" />}
                    {!isRecent && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r + 3}
                        fill="none"
                        stroke={color}
                        strokeWidth={0.5}
                        opacity={0.35}
                        style={{
                          animation: "baton-idle-pulse 3.2s ease-in-out infinite",
                          animationDelay: `${(i % 12) * 0.25}s`,
                        }}
                      />
                    )}
                    <circle cx={p.x} cy={p.y} r={r} fill={color} opacity={0.85} />
                  </g>
                );
              })}
            </svg>
          </div>
          {digest && digest.totalCount > 0 && (
            <div className="border border-purple-700/50 rounded-lg p-3 bg-purple-950/20">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-purple-300">
                  Questions waiting for you
                </h3>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-900/60 text-purple-300 border border-purple-700/50">
                  {digest.totalCount}
                </span>
              </div>
              <div className="space-y-2">
                {digest.groups.flatMap((g: any) =>
                  (g.questions ?? g.items ?? []).slice(0, 3).map((q: any) => (
                    <div key={q.id} className="text-xs border-l-2 border-purple-600/60 pl-2">
                      <div className="text-slate-300 line-clamp-2">{q.text}</div>
                      <div className="text-slate-500 mt-0.5">
                        — {q.askerName ?? g.askerName ?? "teammate"}
                      </div>
                    </div>
                  )),
                )}
              </div>
              <button
                onClick={startDigestSession}
                className="mt-2 w-full text-xs px-2 py-1.5 rounded-lg bg-purple-700/60 hover:bg-purple-600/60 text-purple-100 border border-purple-600/50 transition-colors"
              >
                Answer these in a digest session →
              </button>
            </div>
          )}
        </div>
      )}

      {/* Meeting bot join modal \u2014 real Butterbase AI Meetings bot */}
      {meetingModalOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 max-w-md w-full">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-slate-100">🎥 Start meeting with AI agent</h2>
              <button
                onClick={() => setMeetingModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-sm"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Baton's Notetaker bot joins the call, records the transcript (no video), and ingests it into the graph when done.
            </p>
            <input
              type="text"
              value={meetingUrl}
              onChange={(e) => { setMeetingUrl(e.target.value); setMeetingEstimate(null); }}
              placeholder="https://meet.google.com/xxx-xxxx-xxx"
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-sm focus:outline-none focus:border-emerald-500 mb-3"
            />
            {meetingError && <p className="text-xs text-red-400 mb-3">{meetingError}</p>}
            {meetingEstimate !== null ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-300">
                  Estimated cost for a 30-min call: <span className="text-emerald-300 font-medium">${meetingEstimate.toFixed(2)}</span>
                </p>
                <button
                  onClick={confirmStartMeeting}
                  disabled={meetingBusy}
                  className="w-full px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg transition-colors"
                >
                  {meetingBusy ? "Starting\u2026" : "Confirm \u2014 join the call now"}
                </button>
              </div>
            ) : (
              <button
                onClick={requestMeetingEstimate}
                disabled={meetingBusy || !meetingUrl.trim()}
                className="w-full px-4 py-2 text-sm font-medium bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-slate-100 rounded-lg transition-colors"
              >
                {meetingBusy ? "Checking\u2026" : "Get cost estimate"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Session-end summary modal (D6.5) */}
      {summary && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 max-w-2xl w-full max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-slate-100">Session summary</h2>
              <button
                onClick={() => setSummary(null)}
                className="text-slate-400 hover:text-slate-200 text-sm"
              >
                Close
              </button>
            </div>
            <div className="flex gap-4 mb-4 text-sm">
              <div className="text-slate-300">
                <span className="text-slate-500">Facts captured:</span>{" "}
                <span className="font-semibold text-cyan-300">{summary.factsCaptured.length}</span>
              </div>
              <div className="text-slate-300">
                <span className="text-slate-500">Gaps filled:</span>{" "}
                <span className="font-semibold text-amber-300">{summary.gapsFilled}</span>
              </div>
              <div className="text-slate-300">
                <span className="text-slate-500">Coverage delta:</span>{" "}
                <span className="font-semibold text-cyan-300">
                  {Math.round(summary.coverageDelta * 100)}%
                </span>
              </div>
            </div>
            <div className="space-y-2">
              {summary.factsCaptured.length === 0 && (
                <p className="text-slate-500 text-sm">No facts were captured this session.</p>
              )}
              {summary.factsCaptured.map((f) => (
                <div
                  key={f.id}
                  className={`border rounded-lg p-3 ${
                    f.flagged ? "border-red-800/60 bg-red-950/30" : "border-slate-700 bg-slate-800/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm text-slate-200">{f.text}</div>
                      <div className="text-xs text-slate-500 italic mt-1">&ldquo;{f.quote}&rdquo;</div>
                    </div>
                    <button
                      onClick={() => toggleFlag(f.id)}
                      disabled={f.flagged || flagging === f.id}
                      className={`shrink-0 text-xs px-2 py-1 rounded border transition-colors ${
                        f.flagged
                          ? "border-red-700 text-red-300 bg-red-900/40"
                          : "border-slate-600 text-slate-300 hover:border-amber-600 hover:text-amber-300"
                      }`}
                    >
                      {f.flagged ? "✓ flagged" : "flag"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
