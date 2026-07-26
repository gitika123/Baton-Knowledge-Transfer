/**
 * Print the spend ledger total + per-tag breakdown.
 * Run: npm run llm:spend
 */
import { getBudgetGuard } from "@/lib/llm";
import { loadEnv } from "./_env";

loadEnv();

const budget = getBudgetGuard();
const breakdown = budget.perTagBreakdown();

console.log(`\nBaton LLM spend ledger`);
console.log(`  total:   $${budget.totalUsd.toFixed(5)} / $${budget.budgetUsd.toFixed(2)} budget`);
console.log(`  warn at: $${budget.warnThresholdUsd.toFixed(2)} (75%)`);
console.log(`  stop at: $${budget.hardStopUsd.toFixed(2)} (90%)`);
console.log(`\n  per-tag:`);
const tags = Object.keys(breakdown).sort();
if (tags.length === 0) {
  console.log(`    (no entries)`);
} else {
  for (const tag of tags) {
    const b = breakdown[tag];
    console.log(`    ${tag.padEnd(16)} ${String(b.calls).padStart(4)} calls  $${b.usd.toFixed(5)}`);
  }
}
