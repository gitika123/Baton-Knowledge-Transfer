import Link from "next/link";

export default function BillingCancelPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-100 p-6">
      <div className="max-w-md text-center space-y-4">
        <h1 className="text-2xl font-semibold text-zinc-200">Checkout canceled</h1>
        <p className="text-zinc-400 text-sm">
          No charge was made. The full Baton demo remains available — subscribe anytime from the Admin dashboard.
        </p>
        <Link
          href="/admin"
          className="inline-block mt-4 px-4 py-2 rounded-lg border border-zinc-600 hover:border-zinc-500 text-zinc-300 text-sm"
        >
          Back to Admin dashboard
        </Link>
      </div>
    </main>
  );
}
