/**
 * Markdown chunker .
 * Splits on H2/H3 headings, ≤ ~1,200 tokens/chunk, ~150-token overlap,
 * heading-breadcrumb metadata. Falls back to size-based splitting for
 * heading-less docs.
 */

const MAX_TOKENS = 1200;
const OVERLAP_TOKENS = 150;
// Rough token estimate: ~4 chars per token
const CHARS_PER_TOKEN = 4;
const MAX_CHARS = MAX_TOKENS * CHARS_PER_TOKEN;
const OVERLAP_CHARS = OVERLAP_TOKENS * CHARS_PER_TOKEN;

export interface Chunk {
  id: string;
  text: string;
  breadcrumb: string;
  headingPath: string[];
  tokenEstimate: number;
  charOffset: number;
}

/**
 * Split a markdown document into chunks.
 * Strategy: split on H2/H3 headings. If a section exceeds MAX_TOKENS, split
 * it further by paragraphs. Consecutive chunks share ~150-token overlap.
 * Heading-less docs fall back to size-based paragraph splitting.
 */
export function chunkMarkdown(markdown: string, docId = "doc"): Chunk[] {
  const lines = markdown.split(/\r?\n/);
  const sections = splitByHeadings(lines);
  const chunks: Chunk[] = [];

  for (const section of sections) {
    const sectionText = section.text.trim();
    if (!sectionText) continue;

    const sectionTokens = estimateTokens(sectionText);
    if (sectionTokens <= MAX_TOKENS) {
      chunks.push(makeChunk(docId, chunks.length, sectionText, section.breadcrumb, section.headingPath, 0));
    } else {
      // Split large sections by paragraphs with overlap
      const subChunks = splitByParagraphs(sectionText, MAX_CHARS, OVERLAP_CHARS);
      for (let i = 0; i < subChunks.length; i++) {
        chunks.push(
          makeChunk(docId, chunks.length, subChunks[i], section.breadcrumb, section.headingPath, i),
        );
      }
    }
  }

  // If no headings were found, sections will be one big block — split by size
  if (chunks.length === 0 || (chunks.length === 1 && chunks[0].tokenEstimate > MAX_TOKENS)) {
    const allText = markdown.trim();
    const subChunks = splitByParagraphs(allText, MAX_CHARS, OVERLAP_CHARS);
    chunks.length = 0;
    for (let i = 0; i < subChunks.length; i++) {
      chunks.push(makeChunk(docId, chunks.length, subChunks[i], "(root)", [], i));
    }
  }

  return chunks;
}

interface Section {
  text: string;
  breadcrumb: string;
  headingPath: string[];
}

function splitByHeadings(lines: string[]): Section[] {
  const sections: Section[] = [];
  let currentH2 = "";
  let currentH3 = "";
  let buffer: string[] = [];
  let headingPath: string[] = [];

  function flush() {
    const text = buffer.join("\n").trim();
    if (text) {
      const breadcrumb = [currentH2, currentH3].filter(Boolean).join(" > ") || "(root)";
      sections.push({ text, breadcrumb, headingPath: [...headingPath] });
    }
    buffer = [];
  }

  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+)/);
    const h3 = line.match(/^###\s+(.+)/);

    if (h2) {
      flush();
      currentH2 = h2[1].trim();
      currentH3 = "";
      headingPath = [currentH2];
    } else if (h3) {
      flush();
      currentH3 = h3[1].trim();
      headingPath = [currentH2, currentH3].filter(Boolean);
    } else {
      buffer.push(line);
    }
  }
  flush();

  return sections;
}

function splitByParagraphs(text: string, maxChars: number, overlapChars: number): string[] {
  const paragraphs = text.split(/\n\s*\n/);
  const chunks: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    if (current.length + para.length + 2 > maxChars && current) {
      chunks.push(current.trim());
      // Start next chunk with overlap from the end of the current chunk
      const overlap = current.slice(-overlapChars);
      const lastSpace = overlap.lastIndexOf(" ");
      current = lastSpace > 0 ? overlap.slice(lastSpace + 1) : overlap;
    }
    current = current ? current + "\n\n" + para : para;
  }
  if (current.trim()) chunks.push(current.trim());

  // If a single paragraph exceeds maxChars, hard-split it
  const result: string[] = [];
  for (const chunk of chunks) {
    if (chunk.length <= maxChars) {
      result.push(chunk);
    } else {
      for (let i = 0; i < chunk.length; i += maxChars - overlapChars) {
        result.push(chunk.slice(i, i + maxChars));
      }
    }
  }
  return result;
}

function makeChunk(
  docId: string,
  index: number,
  text: string,
  breadcrumb: string,
  headingPath: string[],
  subIndex: number,
): Chunk {
  return {
    id: `${docId}-c${index}`,
    text,
    breadcrumb,
    headingPath,
    tokenEstimate: estimateTokens(text),
    charOffset: 0,
  };
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
