import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Baton — knowledge transfer that asks the right questions",
  description: "An agentic knowledge-transfer system. Demo workspace: Marquee.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-bg-base text-slate-100 antialiased">{children}</body>
    </html>
  );
}
