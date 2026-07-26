import { describe, it, expect } from "vitest";
import { z } from "zod";
import { FakeLlmClient } from "@/lib/llm/fake";
import { ExtractionFailedError } from "@/lib/llm/port";

const FactsSchema = z.object({ facts: z.array(z.object({ text: z.string() })) });

function extractReq() {
  return {
    system: "Extract facts as JSON.",
    user: "Relay routes viewers. Showrunner provisions encoders.",
    schema: FactsSchema as unknown as import("zod").ZodSchema<unknown>,
    tag: "extract" as const,
  };
}

describe("extractJson with repair", () => {
  it("valid JSON → parsed + typed, repairCount 0", async () => {
    const fake = new FakeLlmClient({ extract: [JSON.stringify({ facts: [{ text: "Relay routes viewers." }] })] });
    const res = await fake.extractJson<{ facts: { text: string }[] }>(extractReq());
    expect(res.repairCount).toBe(0);
    expect(res.data.facts).toHaveLength(1);
    expect(res.data.facts[0].text).toBe("Relay routes viewers.");
  });

  it("invalid then valid repair → result with repairCount 1", async () => {
    const fake = new FakeLlmClient({
      extract: ["{not valid json", JSON.stringify({ facts: [{ text: "Relay routes viewers." }] })],
    });
    const res = await fake.extractJson<{ facts: { text: string }[] }>(extractReq());
    expect(res.repairCount).toBe(1);
    expect(res.data.facts).toHaveLength(1);
  });

  it("invalid twice → ExtractionFailedError including both raw responses", async () => {
    const fake = new FakeLlmClient({ extract: ["{bad", "also bad{"] });
    try {
      await fake.extractJson(extractReq());
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ExtractionFailedError);
      const err = e as ExtractionFailedError;
      expect(err.rawResponses).toHaveLength(2);
      expect(err.rawResponses[0]).toBe("{bad");
      expect(err.rawResponses[1]).toBe("also bad{");
    }
  });

  it("schema violation (valid JSON, wrong shape) triggers repair path", async () => {
    const fake = new FakeLlmClient({
      extract: [JSON.stringify({ wrongKey: 123 }), JSON.stringify({ facts: [{ text: "ok" }] })],
    });
    const res = await fake.extractJson<{ facts: { text: string }[] }>(extractReq());
    expect(res.repairCount).toBe(1);
    expect(res.data.facts[0].text).toBe("ok");
  });

  it("tolerates code-fenced JSON in the response", async () => {
    const fake = new FakeLlmClient({
      extract: ["```json\n" + JSON.stringify({ facts: [{ text: "fenced" }] }) + "\n```"],
    });
    const res = await fake.extractJson<{ facts: { text: string }[] }>(extractReq());
    expect(res.repairCount).toBe(0);
    expect(res.data.facts[0].text).toBe("fenced");
  });
});
