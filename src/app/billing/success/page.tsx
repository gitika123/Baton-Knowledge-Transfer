import Link from "next/link";

export default function BillingSuccessPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-100 p-6">
      <div className="max-w-md text-center space-y-4">
        <h1 className="text-2xl font-semibold text-emerald-400">Handover plan active</h1>
        <p className="text-zinc-400 text-sm">
          Payment completed through Butterbase billing. Your org subscription is processing — refresh the Admin dashboard to see status.
        </p>
        <p className="text-xs text-zinc-600">
          Jamie, Marcus, and the full demo flow were never blocked — this only records org entitlement.
        </p>
        <Link
          href="/admin"
          className="inline-block mt-4 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-sm"
        >
          Back to Admin dashboard
        </Link>
      </div>
    </main>
  );
}
