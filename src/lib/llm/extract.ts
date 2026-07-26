import { ZodError } from "zod";
import { ExtractionFailedError, type ExtractionResult, type ExtractRequest } from "./port";

/**
 * Shared extractJson-with-repair logic . Calls `getText` to obtain a
 * raw model response, parses + zod-validates it; on failure makes exactly one
 * repair call ("The JSON was invalid: <errors>. Return corrected JSON only.")
 * and then throws a typed ExtractionFailedError if still invalid.
 *
 * `getText` is provided by the adapter (fake or router) and is responsible for
 * issuing the actual completion call with JSON-instruction framing.
 */
export async function extractJsonWithRepair<T>(
  getText: (opts: { system: string; user: string; repairErrors?: string }) => Promise<string>,
  req: ExtractRequest,
): Promise<ExtractionResult<T>> {
  const rawResponses: string[] = [];
  const first = await getText({ system: req.system, user: req.user });
  rawResponses.push(first);

  const firstParsed = tryParseValidate<T>(first, req.schema);
  if (firstParsed.ok) {
    return { data: firstParsed.value, repairCount: 0, rawResponses };
  }

  // one repair call
  const repair = await getText({
    system: req.system,
    user: `The JSON was invalid: ${firstParsed.error}. Return corrected JSON only.`,
  });
  rawResponses.push(repair);

  const repairParsed = tryParseValidate<T>(repair, req.schema);
  if (repairParsed.ok) {
    return { data: repairParsed.value, repairCount: 1, rawResponses };
  }

  throw new ExtractionFailedError(
    `extractJson failed after one repair attempt. Last error: ${repairParsed.error}`,
    rawResponses,
  );
}

function tryParseValidate<T>(raw: string, schema: import("zod").ZodSchema<unknown>):
  | { ok: true; value: T }
  | { ok: false; error: string } {
  const json = extractJsonBlock(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    return { ok: false, error: `JSON.parse failed: ${(e as Error).message}` };
  }
  const result = schema.safeParse(parsed);
  if (result.success) return { ok: true, value: result.data as T };
  const zerr = result.error as ZodError;
  return { ok: false, error: zerr.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
}

/** Tolerant JSON extraction: strips code fences and leading/trailing prose. */
export function extractJsonBlock(raw: string): string {
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  // if there's still surrounding prose, try to slice the outermost JSON object/array
  const firstBrace = s.search(/[{[]/);
  const lastBrace = Math.max(s.lastIndexOf("}"), s.lastIndexOf("]"));
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    s = s.slice(firstBrace, lastBrace + 1);
  }
  return s;
}
