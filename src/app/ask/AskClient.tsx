"use client";

import { useState, useCallback, useEffect } from "react";
import { MessageCircle } from "lucide-react";
import { isRealtimeEnabled, useTableChanges } from "@/lib/realtime/useTableChanges";

interface Citation {
  factId: string;
  factText: string;
  verbatimQuote: string;
  author: { name: string; avatarUrl: string | null; status: string | null } | null;
  source: { kind: string; title: string | null; heldAt: string | null; uploadedAt: string | null } | null;
}

interface FinalFrame {
  type: "final";
  answer: string | null;
  confidence: number;
  confidenceBand: "high" | "medium" | "refused";
  components: {
    maxSim: number;
    meanTop3Sim: number;
    groundingScore: number;
    maxSimWeighted: number;
    meanTop3Weighted: number;
    groundingWeighted: number;
  };
  citations: Citation[];
  relatedFacts?: Citation[];
  escalation?: {
    id: string;
    routedToName: string;
    status: string;
    ruleNumber: number;
    explanation: string;
  };
  memoryHints?: Array<{
    title: string;
    description: string;
    resolutionTaken: string | null;
    kind: string | null;
  }>;
  questionId: string;
  toolSteps?: string[];
}

interface Message {
  role: "user" | "assistant";
  text: string;
  finalFrame?: FinalFrame;
  pending?: boolean;
}

interface QuestionHistory {
  id: string;
  text: string;
  status: string;
  created_at: string;
}

const BAND_COLORS: Record<string, string> = {
  high: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  medium: "bg-accent/15 text-accent border-accent/30",
  refused: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

const BAND_LABELS: Record<string, string> = {
  high: "Grounded · High",
  medium: "Grounded · Medium",
  refused: "Not grounded — escalating",
};

const STATUS_COLORS: Record<string, string> = {
  departed: "bg-red-500/20 text-red-300",
  departing: "bg-amber-500/20 text-amber-300",
  active: "bg-emerald-500/20 text-emerald-300",
};

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith("{") && trimmed.includes("\"answerable\"");
}

function displayAnswer(msg: Message): string {
  if (msg.finalFrame?.answer) return msg.finalFrame.answer;
  if (msg.text && !looksLikeJson(msg.text)) return msg.text;
  return msg.pending ? "..." : "";
}

function formatDate(dateStr: string | null): string {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  const now = new Date();
  const months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if (months >= 12) return `${Math.floor(months / 12)} year${Math.floor(months / 12) > 1 ? "s" : ""} ago`;
  if (months >= 1) return `${months} month${months > 1 ? "s" : ""} ago`;
  const days = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (days >= 1) return `${days} day${days > 1 ? "s" : ""} ago`;
  return "recently";
}

function Avatar({ name, avatarUrl }: { name: string; avatarUrl: string | null }) {
  if (avatarUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={avatarUrl} alt={name} className="w-8 h-8 rounded-full" />;
  }
  const initials = name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  const colors = ["bg-teal-600", "bg-blue-600", "bg-purple-600", "bg-amber-600"];
  const colorIdx = name.charCodeAt(0) % colors.length;
  return (
    <div className={`w-8 h-8 rounded-full ${colors[colorIdx]} flex items-center justify-center text-white text-xs font-bold`}>
      {initials}
    </div>
  );
}

interface Notification {
  id: string;
  kind: string;
  payload: {
    questionText: string;
    answerText: string;
    citation: string;
    factQuote?: string;
  };
  createdAt: string;
}

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export default function AskClient() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [turnIndex, setTurnIndex] = useState(0);
  const [history, setHistory] = useState<QuestionHistory[]>([]);
  const [expandedQuotes, setExpandedQuotes] = useState<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [toast, setToast] = useState<Notification | null>(null);
  const [openNotif, setOpenNotif] = useState<Notification | null>(null);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  // AbortController ref for future cancellation support

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/questions");
      if (res.ok) {
        const data = await res.json();
        setHistory(data.questions ?? []);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications");
      if (res.ok) {
        const data = await res.json();
        const newNotifs = (data.notifications ?? []) as Notification[];
        // Show toast for new notifications
        if (newNotifs.length > notifications.length && newNotifs.length > 0) {
          setToast(newNotifs[0]);
          setTimeout(() => setToast(null), 8000);
        }
        setNotifications(newNotifs);
      }
    } catch {
      // ignore
    }
  }, [notifications.length]);

  useEffect(() => {
    fetchHistory();
    fetchNotifications();
    if (isRealtimeEnabled()) return; // useTableChanges subscription below replaces polling
    // Poll for notifications every 3 seconds (D3 realtime via polling — default/test mode)
    const interval = setInterval(fetchNotifications, 3000);
    return () => clearInterval(interval);
  }, [fetchHistory, fetchNotifications]);

  // Resolve "me" once for client-side filtering of realtime notification events
  // (server RLS on `notifications` isn't necessarily configured yet — see
  // src/lib/realtime/client.ts). No-op in poll mode.
  useEffect(() => {
    if (!isRealtimeEnabled()) return;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.profile?.user_id) setMyUserId(data.profile.user_id);
      })
      .catch(() => {});
  }, []);

  // Realtime path (Act 4 money shot): push instead of 3s poll when enabled.
  useTableChanges<{ id: string; user_id: string; kind: string; payload_json: string; created_at: string }>(
    "notifications",
    (event) => {
      if (event.op !== "INSERT" || !event.record) return;
      const row = event.record;
      let payload: Notification["payload"];
      try {
        payload = JSON.parse(row.payload_json);
      } catch {
        return;
      }
      const notif: Notification = { id: row.id, kind: row.kind, payload, createdAt: row.created_at };
      setNotifications((prev) => (prev.some((n) => n.id === notif.id) ? prev : [notif, ...prev]));
      setToast(notif);
      setTimeout(() => setToast(null), 8000);
    },
    { filter: (row) => myUserId !== null && row.user_id === myUserId, enabled: myUserId !== null },
  );

  async function markNotificationRead(notifId: string) {
    try {
      await fetch(`/api/notifications/${notifId}/read`, { method: "POST" });
      setNotifications((prev) => prev.filter((n) => n.id !== notifId));
      setOpenNotif(null);
      fetchHistory(); // refresh question statuses
    } catch {
      // ignore
    }
  }

  const toggleQuote = (factId: string) => {
    setExpandedQuotes((prev) => {
      const next = new Set(prev);
      if (next.has(factId)) next.delete(factId);
      else next.add(factId);
      return next;
    });
  };

  const handleSend = useCallback(async () => {
    if (!input.trim() || loading) return;
    const question = input.trim();
    setInput("");
    setLoading(true);

    setMessages((prev) => [...prev, { role: "user", text: question }]);

    const assistantMsg: Message = { role: "assistant", text: "", pending: true };
    setMessages((prev) => [...prev, assistantMsg]);

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: question, turnIndex }),
      });
      setTurnIndex((i) => i + 1);

      if (!res.ok || !res.body) {
        setMessages((prev) => prev.map((m, i) =>
          i === prev.length - 1 ? { ...m, text: "Error: could not get response", pending: false } : m,
        ));
        setLoading(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let proseText = "";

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
                proseText += event.text;
                setMessages((prev) => prev.map((m, i) =>
                  i === prev.length - 1 ? { ...m, text: proseText, pending: false } : m,
                ));
              } else if (event.type === "final") {
                setMessages((prev) => prev.map((m, i) =>
                  i === prev.length - 1 ? { ...m, finalFrame: event, pending: false } : m,
                ));
                fetchHistory();
              }
            } catch {
              // skip
            }
          }
        }
      }
    } catch {
      setMessages((prev) => prev.map((m, i) =>
        i === prev.length - 1 ? { ...m, text: "Error: request failed", pending: false } : m,
      ));
    } finally {
      setLoading(false);
    }
  }, [input, loading, turnIndex, fetchHistory]);

  return (
    <div className="flex gap-6 h-[calc(100vh-200px)]">
      {/* Chat thread */}
      <div className="flex-1 flex flex-col bg-bg-panel/40 border border-white/10 rounded-2xl overflow-hidden">
        <div className="flex-1 overflow-y-auto space-y-5 p-5">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center text-center mt-16 gap-2">
              <div className="w-11 h-11 rounded-full bg-accent/10 border border-accent/25 grid place-items-center mb-1">
                <MessageCircle className="w-5 h-5 text-accent" />
              </div>
              <p className="text-slate-300 text-sm font-medium">Ask anything about Video Delivery</p>
              <p className="text-slate-500 text-xs max-w-sm">
                Relay, Showrunner, Forge, or the people behind them — every answer comes with a name and a source.
              </p>
            </div>
          )}
          {messages.map((msg, i) => (
            <div key={i} className={`${msg.role === "user" ? "text-slate-100" : "text-slate-300"}`}>
              {msg.role === "user" && (
                <div className="bg-accent/15 border border-accent/25 text-slate-100 rounded-2xl rounded-tr-sm px-4 py-2.5 max-w-2xl ml-auto">
                  {msg.text}
                </div>
              )}
              {msg.role === "assistant" && (
                <div className="space-y-3">
                  {msg.finalFrame?.toolSteps && msg.finalFrame.toolSteps.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-w-2xl">
                      {msg.finalFrame.toolSteps.map((step, i) => (
                        <span
                          key={i}
                          className="text-[11px] px-2 py-1 rounded-full bg-indigo-950/50 border border-indigo-800/50 text-indigo-300"
                        >
                          {i === 0 ? "🔍" : i === 1 ? "📐" : "🔀"} {step}
                        </span>
                      ))}
                    </div>
                  )}
                  {displayAnswer(msg) && (
                    <div className="bg-bg-elevated border border-white/10 rounded-xl p-4 max-w-2xl">
                      <p className="text-slate-100 leading-relaxed whitespace-pre-wrap">{displayAnswer(msg)}</p>
                    </div>
                  )}
                  {msg.finalFrame && (
                    <div className="space-y-3 mt-2">
                      {/* Confidence band chip */}
                      <div className="flex items-center gap-2">
                        <span className={`text-xs px-2.5 py-1 rounded-full border font-medium ${BAND_COLORS[msg.finalFrame.confidenceBand]}`}>
                          {BAND_LABELS[msg.finalFrame.confidenceBand]}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums" title={`Confidence: ${msg.finalFrame.confidence.toFixed(4)}\nmaxSim: ${msg.finalFrame.components.maxSim.toFixed(4)} × 0.45 = ${msg.finalFrame.components.maxSimWeighted.toFixed(4)}\nmeanTop3: ${msg.finalFrame.components.meanTop3Sim.toFixed(4)} × 0.25 = ${msg.finalFrame.components.meanTop3Weighted.toFixed(4)}\ngrounding: ${msg.finalFrame.components.groundingScore.toFixed(4)} × 0.30 = ${msg.finalFrame.components.groundingWeighted.toFixed(4)}`}>
                          score: {msg.finalFrame.confidence.toFixed(3)}
                        </span>
                      </div>
                      {/* Provenance cards */}
                      {msg.finalFrame.citations.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Provenance</div>
                          {msg.finalFrame.citations.map((citation) => (
                            <div key={citation.factId} className="bg-bg-elevated border border-white/10 rounded-xl p-3.5">
                              <div className="flex items-start gap-3">
                                {citation.author && (
                                  <Avatar name={citation.author.name} avatarUrl={citation.author.avatarUrl} />
                                )}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    {citation.author && (
                                      <span className="text-sm font-medium text-slate-200">{citation.author.name}</span>
                                    )}
                                    {citation.author?.status && (
                                      <span className={`text-xs px-1.5 py-0.5 rounded ${STATUS_COLORS[citation.author.status] ?? "bg-slate-700/50 text-slate-400"}`}>
                                        {citation.author.status}
                                      </span>
                                    )}
                                    {citation.source && (
                                      <>
                                        <span className="text-slate-600">·</span>
                                        <span className="text-sm text-slate-400">
                                          {citation.source.title}
                                          {citation.source.kind === "KTSession" || citation.source.kind === "transcript" ? " session" : ""}
                                        </span>
                                        {(citation.source.heldAt || citation.source.uploadedAt) && (
                                          <span className="text-xs text-slate-500">
                                            · {formatDate(citation.source.heldAt ?? citation.source.uploadedAt)}
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </div>
                                  <div className="mt-2 text-sm text-slate-400">
                                    {expandedQuotes.has(citation.factId) ? (
                                      <div>
                                        <p className="italic">&ldquo;{citation.verbatimQuote}&rdquo;</p>
                                        <button
                                          onClick={() => toggleQuote(citation.factId)}
                                          className="text-xs text-accent mt-1 hover:underline"
                                        >
                                          Show less
                                        </button>
                                      </div>
                                    ) : (
                                      <div>
                                        <p className="truncate">{citation.verbatimQuote}</p>
                                        <button
                                          onClick={() => toggleQuote(citation.factId)}
                                          className="text-xs text-accent mt-1 hover:underline"
                                        >
                                          Show full quote
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      {/* Refusal state: routing line + related facts */}
                      {msg.finalFrame.confidenceBand === "refused" && msg.finalFrame.escalation && (
                        <div className="space-y-3">
                          {/* Routing line */}
                          <div className="flex items-center gap-2 text-sm flex-wrap">
                            <span className="text-amber-400">→</span>
                            <span className="text-slate-300">
                              Routed to <span className="font-medium text-amber-300">{msg.finalFrame.escalation.routedToName}</span>
                            </span>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              {msg.finalFrame.escalation.status}
                            </span>
                            <span className="text-xs text-slate-500" title={msg.finalFrame.escalation.explanation}>
                              (rule {msg.finalFrame.escalation.ruleNumber})
                            </span>
                          </div>
                          {/* Related facts collapse */}
                          {msg.finalFrame.relatedFacts && msg.finalFrame.relatedFacts.length > 0 && (
                            <div className="border border-white/10 rounded-xl overflow-hidden">
                              <button
                                onClick={() => {
                                  const key = `related-${msg.finalFrame!.questionId}`;
                                  setExpandedQuotes((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(key)) next.delete(key);
                                    else next.add(key);
                                    return next;
                                  });
                                }}
                                className="w-full text-left px-3.5 py-2 bg-bg-elevated text-xs text-slate-400 hover:text-slate-200 transition-colors"
                              >
                                {expandedQuotes.has(`related-${msg.finalFrame.questionId}`)
                                  ? "▼ What I do know (related, but not an answer)"
                                  : "▶ What I do know (related, but not an answer)"}
                              </button>
                              {expandedQuotes.has(`related-${msg.finalFrame.questionId}`) && (
                                <div className="p-3.5 space-y-2">
                                  {msg.finalFrame.relatedFacts.map((fact) => (
                                    <div key={fact.factId} className="text-sm">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        {fact.author && (
                                          <span className="text-slate-300">{fact.author.name}</span>
                                        )}
                                        {fact.author?.status && (
                                          <span className={`text-xs px-1.5 py-0.5 rounded ${STATUS_COLORS[fact.author.status] ?? "bg-slate-700/50 text-slate-400"}`}>
                                            {fact.author.status}
                                          </span>
                                        )}
                                        {fact.source && (
                                          <span className="text-xs text-slate-500">
                                            · {fact.source.title}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-slate-400 mt-1 italic">&ldquo;{fact.verbatimQuote}&rdquo;</p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          {/* Institutional memory hints — judge-verified, never a raw keyword
                              match; visually distinct from cited graph facts since it is
                              unconfirmed until the expert weighs in. */}
                          {msg.finalFrame.memoryHints && msg.finalFrame.memoryHints.length > 0 && (
                            <div className="border border-dashed border-pink-700/40 rounded-xl p-3.5 bg-pink-950/10 space-y-2">
                              <p className="text-xs text-pink-300/80 font-medium">
                                From institutional memory — not yet confirmed
                              </p>
                              {msg.finalFrame.memoryHints.map((hint, i) => (
                                <div key={i} className="text-sm">
                                  <p className="text-slate-300 font-medium">{hint.title}</p>
                                  <p className="text-slate-400 mt-0.5">{hint.description}</p>
                                  {hint.resolutionTaken && (
                                    <p className="text-xs text-slate-500 mt-1">{hint.resolutionTaken}</p>
                                  )}
                                </div>
                              ))}
                              <p className="text-xs text-slate-600">
                                This may already answer your question, but the assigned expert will confirm it still holds.
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Input */}
        <div className="flex gap-2 p-4 border-t border-white/10 bg-bg-panel/60">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Ask a question..."
            disabled={loading}
            className="flex-1 px-4 py-2.5 bg-bg-elevated text-slate-200 rounded-xl border border-white/10 focus:border-accent/50 focus:outline-none focus:ring-1 focus:ring-accent/30 disabled:opacity-50 transition-colors"
          />
          <button
            onClick={handleSend}
            disabled={loading || !input.trim()}
            className="px-5 py-2.5 bg-accent hover:bg-accent-soft text-bg-base font-medium rounded-xl disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {loading ? "…" : "Send"}
          </button>
        </div>
      </div>

      {/* Right rail: Notifications + My questions history */}
      <div className="w-72 flex-shrink-0 flex flex-col gap-5">
        {notifications.length > 0 && (
          <div>
            <h3 className="text-[10px] font-semibold text-emerald-400 uppercase tracking-wider mb-2">Notifications</h3>
            <div className="space-y-2">
              {notifications.map((n) => (
                <button
                  key={n.id}
                  onClick={() => setOpenNotif(n)}
                  className="w-full text-left bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-3 hover:bg-emerald-500/15 transition-colors"
                >
                  <p className="text-xs text-emerald-300 font-medium">Your question was answered</p>
                  <p className="text-xs text-slate-400 line-clamp-1 mt-1">{n.payload.questionText}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex flex-col">
          <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-2">My Questions</h3>
          {history.length === 0 ? (
            <p className="text-xs text-slate-600">No questions yet.</p>
          ) : (
            <div className="space-y-2 overflow-y-auto">
              {history.map((q) => (
                <div key={q.id} className="bg-bg-panel/60 border border-white/10 rounded-xl p-3 hover:border-white/20 transition-colors">
                  <p className="text-xs text-slate-300 line-clamp-2">{q.text}</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className={`text-xs font-medium ${
                      q.status === "delivered" ? "text-emerald-400" :
                      q.status === "resolved" ? "text-accent" :
                      q.status === "asked" ? "text-amber-400" :
                      q.status === "queued" ? "text-slate-400" :
                      "text-slate-500"
                    }`}>{q.status}</span>
                    <span className="text-xs text-slate-600">{formatDate(q.created_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Toast notification (D8.4 realtime) */}
      {toast && (
        <div className="fixed bottom-4 right-4 bg-bg-elevated border border-emerald-500/30 rounded-xl p-4 shadow-2xl shadow-black/40 z-50 max-w-sm animate-in fade-in slide-in-from-bottom-2">
          <p className="text-sm font-semibold text-emerald-300">Your question was answered</p>
          <p className="text-xs text-slate-300 mt-1 line-clamp-2">{toast.payload.questionText}</p>
          <button
            onClick={() => { setOpenNotif(toast); setToast(null); }}
            className="text-xs text-emerald-300 underline mt-2 hover:text-emerald-200"
          >
            View answer
          </button>
        </div>
      )}

      {/* Notification detail modal (answer + provenance) */}
      {openNotif && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-bg-panel border border-white/10 rounded-2xl p-6 max-w-lg w-full shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-emerald-300">Question Answered</h2>
              <button onClick={() => setOpenNotif(null)} className="text-slate-400 hover:text-slate-200 text-sm transition-colors">Close</button>
            </div>
            <div className="space-y-3">
              <div>
                <p className="text-xs text-slate-500 mb-1">Your question</p>
                <p className="text-sm text-slate-200">{openNotif.payload.questionText}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-1">Answer</p>
                <p className="text-sm text-emerald-200">{openNotif.payload.answerText}</p>
              </div>
              {openNotif.payload.factQuote && (
                <div>
                  <p className="text-xs text-slate-500 mb-1">Verbatim quote</p>
                  <p className="text-xs text-slate-400 italic">&ldquo;{openNotif.payload.factQuote}&rdquo;</p>
                </div>
              )}
              <div className="flex items-center gap-2 pt-3 border-t border-white/10">
                <Avatar name="Marcus Webb" avatarUrl={null} />
                <div>
                  <p className="text-xs text-slate-300">Marcus Webb</p>
                  <p className="text-xs text-slate-600">Knowledge transfer session · today</p>
                </div>
              </div>
              <button
                onClick={() => markNotificationRead(openNotif.id)}
                className="w-full px-4 py-2.5 bg-accent hover:bg-accent-soft text-bg-base rounded-xl text-sm font-medium transition-colors"
              >
                Mark as read
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
