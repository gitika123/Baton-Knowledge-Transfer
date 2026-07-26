import { describe, it, expect } from "vitest";
import { FakeLlmClient } from "@/lib/llm/fake";
import { LlmError } from "@/lib/llm/port";

describe("FakeLlmClient", () => {
  it("consumes the queue in order", async () => {
    const fake = new FakeLlmClient({ answerer: ["first", "second", "third"] });
    const req = { system: "s", messages: [{ role: "user" as const, content: "x" }], tag: "answerer" as const };
    expect(await fake.complete(req)).toBe("first");
    expect(await fake.complete(req)).toBe("second");
    expect(await fake.complete(req)).toBe("third");
  });

  it("throws naming the tag when the queue is empty", async () => {
    const fake = new FakeLlmClient({ answerer: [] });
    const req = { system: "s", messages: [{ role: "user" as const, content: "x" }], tag: "answerer" as const };
    await expect(fake.complete(req)).rejects.toThrow(LlmError);
    await expect(fake.complete(req)).rejects.toThrow(/answerer/);
  });

  it("throws naming the tag when no fixture map key exists", async () => {
    const fake = new FakeLlmClient({});
    const req = { system: "s", messages: [{ role: "user" as const, content: "x" }], tag: "interviewer" as const };
    await expect(fake.complete(req)).rejects.toThrow(/interviewer/);
  });

  it("streaming yields the response in ≥2 chunks", async () => {
    const fake = new FakeLlmClient({ answerer: ["abcdefgh"] });
    const req = { system: "s", messages: [{ role: "user" as const, content: "x" }], tag: "answerer" as const };
    const chunks: string[] = [];
    for await (const c of fake.completeStream(req)) chunks.push(c);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.join("")).toBe("abcdefgh");
  });
});
