import {
  LlmError,
  type LlmClient,
  type CompleteRequest,
  type ExtractRequest,
  type ExtractionResult,
  type ChatMessage,
} from "./port";
import { extractJsonWithRepair } from "./extract";

/**
 * Scripted fake adapter (spec Testing Decisions seam 2). Reads a fixture map
 * `{ tag → queue of responses }`; each test provides its own fixtures. Throws
 * if a tag's queue is empty (tests must be explicit). Streaming yields the
 * response in ≥2 chunks. The fake is unaffected by the budget guard.
 */
export type FakeFixtures = Partial<Record<string, string[]>>;

export class FakeLlmClient implements LlmClient {
  constructor(private fixtures: FakeFixtures = {}) {}

  setFixtures(fixtures: FakeFixtures): void {
    this.fixtures = fixtures;
  }

  private take(tag: string): string {
    const queue = this.fixtures[tag];
    if (!queue || queue.length === 0) {
      throw new LlmError(`FakeLlmClient: no fixture queued for tag "${tag}"`);
    }
    return queue.shift() as string;
  }

  async complete(req: CompleteRequest): Promise<string> {
    return this.take(req.tag);
  }

  async *completeStream(req: CompleteRequest): AsyncIterable<string> {
    const text = this.take(req.tag);
    // yield in ≥2 chunks
    const mid = Math.max(1, Math.floor(text.length / 2));
    yield text.slice(0, mid);
    if (text.slice(mid).length > 0) yield text.slice(mid);
  }

  async extractJson<T>(req: ExtractRequest): Promise<ExtractionResult<T>> {
    return extractJsonWithRepair<T>(
      async (opts) => {
        // The fake ignores the system/user framing and just returns the next
        // queued response for the tag. The repair call consumes the next entry.
        const messages: ChatMessage[] = [
          { role: "system", content: opts.system },
          { role: "user", content: opts.repairErrors ? opts.user + `\n\nRepair: ${opts.repairErrors}` : opts.user },
        ];
        void messages;
        return this.take(req.tag);
      },
      req,
    );
  }
}
