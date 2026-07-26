/**
 * Seed content manifest . Maps each authored file to its
 * `doc_type` and `project_key`. All seed docs belong to the `video-delivery`
 * project. Sofia's transcript is registered as a legacy KT session.
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export type DocType = "wiki" | "runbook" | "policy" | "issues" | "transcript";

export interface SeedDoc {
  filename: string;
  path: string;
  title: string;
  docType: DocType;
  projectKey: string;
  /** For legacy transcripts: the named historical giver. */
  legacyGiverName?: string;
  /** For legacy transcripts: ISO date the session was held. */
  legacyHeldAt?: string;
}

export const PROJECT_KEY = "video-delivery";

export const SEED_DOCS: SeedDoc[] = [
  {
    filename: "marquee-delivery-overview.md",
    path: resolve(__dirname, "content/marquee-delivery-overview.md"),
    title: "Marquee Video Delivery — Architecture Overview",
    docType: "wiki",
    projectKey: PROJECT_KEY,
  },
  {
    filename: "relay-runbook.md",
    path: resolve(__dirname, "content/relay-runbook.md"),
    title: "Relay Runbook",
    docType: "runbook",
    projectKey: PROJECT_KEY,
  },
  {
    filename: "live-event-playbook.md",
    path: resolve(__dirname, "content/live-event-playbook.md"),
    title: "Live Event Playbook",
    docType: "policy",
    projectKey: PROJECT_KEY,
  },
  {
    filename: "relay-incident-log.md",
    path: resolve(__dirname, "content/relay-incident-log.md"),
    title: "Relay Incident Log",
    docType: "issues",
    projectKey: PROJECT_KEY,
  },
  {
    filename: "forge-pipeline.md",
    path: resolve(__dirname, "content/forge-pipeline.md"),
    title: "Forge — VOD Encoding Pipeline",
    docType: "wiki",
    projectKey: PROJECT_KEY,
  },
  {
    filename: "sofia-forge-kt-transcript.md",
    path: resolve(__dirname, "content/sofia-forge-kt-transcript.md"),
    title: "Sofia Reyes — Forge Knowledge-Transfer Transcript",
    docType: "transcript",
    projectKey: PROJECT_KEY,
    legacyGiverName: "Sofia Reyes",
    legacyHeldAt: "2025-09-04T10:00:00Z",
  },
];
