import Link from "next/link";
import { LogoutButton } from "@/components/LogoutButton";
import type { Profile } from "@/lib/appdata/port";
import { portalForRole } from "@/lib/auth/server";

interface PortalShellProps {
  title: string;
  subtitle: string;
  profile: Profile;
  children?: React.ReactNode;
}

function navLinks(role: Profile["role"]): Array<{ href: string; label: string }> {
  const links = [{ href: portalForRole(role), label: role === "expert" ? "Interview" : role === "admin" ? "Admin" : "Ask" }];
  links.push({ href: "/graph", label: "Graph" });
  links.push({ href: "/brain", label: "Brain" });
  return links;
}

function initials(name: string): string {
  return name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
}

export function PortalShell({ title, subtitle, profile, children }: PortalShellProps) {
  const links = navLinks(profile.role);
  return (
    <main className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-bg-panel/70 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-accent font-semibold tracking-tight">Baton</span>
            <span className="text-slate-700">·</span>
            <span className="text-sm text-slate-300">{title}</span>
          </div>
          <nav className="flex items-center gap-1">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="text-sm text-slate-400 hover:text-slate-100 hover:bg-white/5 px-3 py-1.5 rounded-md transition-colors"
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-full bg-accent/15 border border-accent/30 grid place-items-center text-[11px] font-semibold text-accent">
                {initials(profile.name)}
              </div>
              <span className="text-sm text-slate-400">{profile.name}</span>
            </div>
            <LogoutButton />
          </div>
        </div>
      </header>
      <section className="max-w-6xl mx-auto px-6 py-10">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-50" style={{ textWrap: "balance" }}>{title}</h1>
        <p className="mt-2 text-slate-400">{subtitle}</p>
        <div className="mt-8">{children}</div>
      </section>
      <footer className="border-t border-white/10 mt-12">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-center gap-4 text-[11px] text-slate-600">
          <span>Powered by</span>
          <span className="text-slate-400">Butterbase</span>
          <span>·</span>
          <span className="text-slate-400">Neo4j Aura</span>
          <span>·</span>
          <span className="text-slate-400">RocketRide</span>
        </div>
      </footer>
    </main>
  );
}
