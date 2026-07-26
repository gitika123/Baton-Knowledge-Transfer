import { getConfig } from "@/config";
import { RouterLlmClient } from "./router";
import { FakeLlmClient, type FakeFixtures } from "./fake";
import { getBudgetGuard } from "./budget";
import { getDefaultFakeFixtures } from "./default-fixtures";
import type { LlmClient } from "./port";

export { FakeLlmClient } from "./fake";
export { RouterLlmClient } from "./router";
export { getBudgetGuard, BudgetGuard } from "./budget";
export * from "./port";
export { estimateUsd, priceForModel } from "./prices";

let _client: LlmClient | null = null;
let _fake: FakeLlmClient | null = null;

/**
 * Returns the active LlmClient. `LLM_ADAPTER=fake` selects the scripted fake
 * (deterministic tests); otherwise the router adapter (live). The fake is a
 * process singleton so tests can pre-load fixtures before the app boots.
 */
export function getLlmClient(): LlmClient {
  if (_client) return _client;
  const adapter = process.env.LLM_ADAPTER ?? "router";
  if (adapter === "fake") {
    _fake ??= new FakeLlmClient();
    _client = _fake;
    return _client;
  }
  const cfg = getConfig();
  _client = new RouterLlmClient(
    cfg.router.baseUrl,
    cfg.router.apiKey,
    cfg.models,
    getBudgetGuard(),
  );
  return _client;
}

/** Returns the shared fake client (for tests to load fixtures). */
export function getFakeLlmClient(): FakeLlmClient {
  if (!_fake) {
    _fake = new FakeLlmClient();
    // Only auto-load defaults when explicitly requested (e2e dev server).
    // Integration tests install their own fixtures, preserving throw-on-empty.
    if (process.env.BATON_LOAD_DEFAULT_FIXTURES === "true") {
      _fake.setFixtures(getDefaultFakeFixtures());
    }
    _client = _fake;
  }
  return _fake;
}

/** Test-only: reset the singleton. */
export function _resetLlmClient(): void {
  _client = null;
  _fake = null;
}

/** Test-only: install a specific fake fixture set on the shared fake client. */
export function installFakeFixtures(fixtures: FakeFixtures): FakeLlmClient {
  const fake = getFakeLlmClient();
  fake.setFixtures(fixtures);
  _client = fake;
  return fake;
}
