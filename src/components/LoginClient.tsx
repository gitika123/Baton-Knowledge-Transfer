"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { Wrench, LifeBuoy, Terminal, ShieldCheck, Lock, ArrowRight, Database, Workflow, Bot } from "lucide-react";

interface PersonaCard {
  email: string;
  name: string;
  role: "admin" | "expert" | "receiver";
  roleLabel: string;
  initials: string;
  accent: string;
  icon: typeof Wrench;
}

const PERSONAS: PersonaCard[] = [
  { email: "marcus@marquee.demo", name: "Marcus Webb", role: "expert", roleLabel: "Departing expert", initials: "MW", accent: "from-teal-400 to-cyan-500", icon: Wrench },
  { email: "jamie@marquee.demo", name: "Jamie Torres", role: "receiver", roleLabel: "Receiver · SRE backfill", initials: "JT", accent: "from-sky-400 to-indigo-500", icon: LifeBuoy },
  { email: "alex@marquee.demo", name: "Alex Kim", role: "receiver", roleLabel: "Receiver · backend", initials: "AK", accent: "from-violet-400 to-fuchsia-500", icon: Terminal },
  { email: "admin@marquee.demo", name: "Admin", role: "admin", roleLabel: "Engineering director", initials: "AD", accent: "from-amber-400 to-orange-500", icon: ShieldCheck },
];

const ROLE_BADGE: Record<PersonaCard["role"], string> = {
  expert: "bg-teal-500/15 text-teal-300 border-teal-500/30",
  receiver: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  admin: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

const ROLE_PORTAL: Record<PersonaCard["role"], string> = {
  admin: "/admin",
  expert: "/interview",
  receiver: "/ask",
};

export function LoginClient() {
  const router = useRouter();
  const [selected, setSelected] = useState<PersonaCard | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: selected.email, password }),
      });
      if (!res.ok) {
        setError(res.status === 401 ? "Wrong password." : `Login failed (${res.status})`);
        setBusy(false);
        return;
      }
      router.push(ROLE_PORTAL[selected.role]);
    } catch {
      setError("Network error");
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
      <div className="text-center mb-10 max-w-2xl">
        <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs text-accent mb-6">
          <Bot className="h-3.5 w-3.5" /> Agentic knowledge transfer
        </div>
        <h1 className="text-5xl font-semibold tracking-tight text-white">
          Knowledge leaves. <span className="text-accent">Baton keeps it.</span>
        </h1>
        <p className="mt-4 text-lg text-slate-400">
          An agent interviews your departing expert, builds a provenance-first knowledge graph,
          and answers the team&rsquo;s questions — or refuses and finds the human who knows.
        </p>
        <div className="mt-6 flex items-center justify-center gap-5 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5"><Workflow className="h-3.5 w-3.5 text-accent/70" /> RocketRide pipelines</span>
          <span className="inline-flex items-center gap-1.5"><Database className="h-3.5 w-3.5 text-accent/70" /> Neo4j Aura graph</span>
          <span className="inline-flex items-center gap-1.5"><Bot className="h-3.5 w-3.5 text-accent/70" /> Butterbase auth · AI · realtime</span>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 max-w-4xl">
        {PERSONAS.map((p) => {
          const Icon = p.icon;
          const active = selected?.email === p.email;
          return (
            <Card
              key={p.email}
              role="button"
              tabIndex={0}
              onClick={() => { setSelected(p); setError(null); }}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSelected(p)}
              className={cn(
                "cursor-pointer p-5 transition-all hover:-translate-y-0.5",
                active ? "border-accent ring-1 ring-accent/50" : "hover:border-accent/60",
              )}
            >
              <div className={cn("mx-auto h-16 w-16 rounded-full bg-gradient-to-br grid place-items-center text-xl font-semibold text-bg-base", p.accent)}>
                {p.initials}
              </div>
              <div className="mt-4 text-center">
                <div className="font-medium text-white">{p.name}</div>
                <div className="text-xs text-slate-400 mt-0.5">{p.roleLabel}</div>
                <span className={cn("mt-2 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide", ROLE_BADGE[p.role])}>
                  <Icon className="h-3 w-3" /> {p.role}
                </span>
              </div>
            </Card>
          );
        })}
      </div>

      <form onSubmit={login} className={cn("mt-8 w-full max-w-sm transition-opacity", selected ? "opacity-100" : "opacity-40 pointer-events-none")}>
        <label className="text-xs text-slate-500 uppercase tracking-wide" htmlFor="pw">
          {selected ? `Sign in as ${selected.name}` : "Select a persona"}
        </label>
        <div className="mt-2 flex gap-2">
          <div className="relative flex-1">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
            <input
              id="pw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Workspace password"
              autoComplete="current-password"
              className="w-full rounded-lg border border-slate-700 bg-slate-900/60 pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/50"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !password}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-bg-base transition hover:brightness-110 disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Sign in"} <ArrowRight className="h-4 w-4" />
          </button>
        </div>
        {error && <p className="mt-3 text-sm text-rose-400">{error}</p>}
        <p className="mt-3 text-[11px] text-slate-600">
          Butterbase end-user auth — JWTs verified against the app&rsquo;s JWKS.
        </p>
      </form>
    </main>
  );
}
