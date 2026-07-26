/**
 * Transcript chunker .
 * Groups consecutive speaker turns into ~800-token windows, never splitting
 * mid-turn, carrying speaker names per chunk.
 */

import { estimateTokens } from "./chunker";

const TARGET_WINDOW_TOKENS = 800;

export interface TranscriptTurn {
  speaker: string;
  text: string;
  turnIndex: number;
}

export interface TranscriptChunk {
  id: string;
  text: string;
  breadcrumb: string;
  headingPath: string[];
  tokenEstimate: number;
  charOffset: number;
  speakers: string[];
  turns: TranscriptTurn[];
}

/**
 * Parse a markdown transcript into turns.
 * Expects lines like:
 *   **Speaker:** text
 * or
 *   **Speaker:** text continuing on next lines
 */
export function parseTranscript(markdown: string): TranscriptTurn[] {
  const lines = markdown.split(/\r?\n/);
  const turns: TranscriptTurn[] = [];
  let currentSpeaker = "";
  let currentText: string[] = [];
  let turnIndex = 0;

  function flush() {
    const text = currentText.join("\n").trim();
    if (currentSpeaker && text) {
      turns.push({ speaker: currentSpeaker, text, turnIndex });
      turnIndex++;
    }
    currentText = [];
  }

  for (const line of lines) {
    const match = line.match(/^\*\*(.+?):\*\*\s*(.*)/);
    if (match) {
      flush();
      currentSpeaker = match[1].trim();
      if (match[2]) currentText.push(match[2]);
    } else if (line.startsWith("#") || line.startsWith(">") || line.startsWith("---")) {
      // Skip headers, blockquotes, and separators
      if (currentSpeaker && currentText.length > 0) {
        flush();
        currentSpeaker = "";
      }
    } else if (line.trim() && currentSpeaker) {
      currentText.push(line);
    }
  }
  flush();

  return turns;
}

/**
 * Group turns into ~800-token windows, never splitting mid-turn.
 */
export function chunkTranscript(markdown: string, docId = "doc"): TranscriptChunk[] {
  const turns = parseTranscript(markdown);
  if (turns.length === 0) return [];

  const chunks: TranscriptChunk[] = [];
  let window: TranscriptTurn[] = [];
  let windowTokens = 0;

  for (const turn of turns) {
    const turnTokens = estimateTokens(turn.text);
    if (windowTokens + turnTokens > TARGET_WINDOW_TOKENS && window.length > 0) {
      // Flush current window
      chunks.push(makeTranscriptChunk(docId, chunks.length, window));
      window = [];
      windowTokens = 0;
    }
    window.push(turn);
    windowTokens += turnTokens;
  }

  if (window.length > 0) {
    chunks.push(makeTranscriptChunk(docId, chunks.length, window));
  }

  return chunks;
}

function makeTranscriptChunk(docId: string, index: number, turns: TranscriptTurn[]): TranscriptChunk {
  const speakers = [...new Set(turns.map((t) => t.speaker))];
  const text = turns
    .map((t) => `**${t.speaker}:** ${t.text}`)
    .join("\n\n");
  return {
    id: `${docId}-tc${index}`,
    text,
    breadcrumb: `Transcript window ${index + 1}`,
    headingPath: ["Transcript"],
    tokenEstimate: estimateTokens(text),
    charOffset: 0,
    speakers,
    turns,
  };
}
