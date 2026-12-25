import "server-only";
import type { WorkTransaction } from "@/features/work/database";
import { formatIssueKey } from "@/features/work/issue-key";
import { WorkError } from "@/features/work/work-error";

/** Words that say nothing about what an issue is about. */
const SMALL_WORDS = new Set(
  "the and for with from that this when not are was its can into add fix make use".split(" "),
);

/** Titles rarely have more. It keeps the question to the database short. */
const MAX_WORDS = 12;
const MAX_SIMILAR = 5;
/** More than half of the words are the same. */
const ENOUGH = 0.6;

export const wordsOf = (title: string) => {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].filter((word) => !SMALL_WORDS.has(word)).slice(0, MAX_WORDS);
};

/** "photo" and "photos", "save" and "saves", but not "event" and "even". */
const isSameWord = (a: string, b: string) => {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.startsWith(short) && long.length - short.length <= (short.length > 3 ? 2 : 0);
};

/** From 0, nothing in common, to 1, the same words in any order. */
export const similarityOf = (a: string[], b: string[]) => {
  if (!a.length || !b.length) return 0;
  const shared = a.filter((word) => b.some((other) => isSameWord(word, other))).length;
  return (2 * shared) / (a.length + b.length);
};

/**
 * Refuses a new issue that sounds like one that is still open, unless its key is among the ones someone has looked at.
 * The refusal has only keys: a title is somebody's text, and whoever shows it has to say so.
 */
export const refuseSimilar = async (tx: WorkTransaction, title: string, lookedAt: string[]) => {
  const words = wordsOf(title);
  if (!words.length) return;

  // The start of a word, so that "photos" also finds "photo".
  const starts = words.map((word) => (word.length > 5 ? word.slice(0, -2) : word));
  const candidates = await tx.issue.findMany({
    where: {
      status: { notIn: ["DONE", "CANCELED", "DUPLICATE"] },
      OR: starts.map((start) => ({ title: { contains: start, mode: "insensitive" } })),
    },
    select: { number: true, title: true },
  });
  const similar = candidates
    .map((issue) => ({ key: formatIssueKey(issue.number), score: similarityOf(words, wordsOf(issue.title)) }))
    .filter(({ key, score }) => score >= ENOUGH && !lookedAt.includes(key))
    .toSorted((a, b) => b.score - a.score)
    .slice(0, MAX_SIMILAR);
  if (similar.length) throw new WorkError("SIMILAR_ISSUES", { similar: similar.map(({ key }) => key) });
};
