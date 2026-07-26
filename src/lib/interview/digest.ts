/**
 * Digest assembly .
 * Groups queued questions by asker for the expert's daily digest hero card.
 * Pure function — no side effects, deterministic ordering.
 */

export interface QueuedQuestion {
  id: string;
  text: string;
  askerUserId: string;
  askerName: string;
  askerAvatarUrl: string | null;
  createdAt: string;
}

export interface DigestGroup {
  askerUserId: string;
  askerName: string;
  askerAvatarUrl: string | null;
  questionCount: number;
  questions: QueuedQuestion[];
}

export interface DigestData {
  totalCount: number;
  askerCount: number;
  groups: DigestGroup[];
  hasQuestions: boolean;
}

/**
 * Assemble digest data from a flat list of queued questions.
 * Groups by asker (sorted by question count desc, then asker name asc).
 * Within each group, questions are sorted by createdAt asc (oldest first).
 */
export function assembleDigest(questions: QueuedQuestion[]): DigestData {
  if (questions.length === 0) {
    return { totalCount: 0, askerCount: 0, groups: [], hasQuestions: false };
  }

  const byAsker = new Map<string, QueuedQuestion[]>();
  for (const q of questions) {
    const list = byAsker.get(q.askerUserId) ?? [];
    list.push(q);
    byAsker.set(q.askerUserId, list);
  }

  const groups: DigestGroup[] = [];
  for (const [askerUserId, qs] of byAsker) {
    qs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    groups.push({
      askerUserId,
      askerName: qs[0].askerName,
      askerAvatarUrl: qs[0].askerAvatarUrl,
      questionCount: qs.length,
      questions: qs,
    });
  }

  // Sort groups: most questions first, then asker name alphabetically
  groups.sort((a, b) => {
    if (b.questionCount !== a.questionCount) return b.questionCount - a.questionCount;
    return a.askerName.localeCompare(b.askerName);
  });

  return {
    totalCount: questions.length,
    askerCount: groups.length,
    groups,
    hasQuestions: true,
  };
}
