import "server-only";
import type { WorkTransaction } from "@/features/work/database";
import { findIssueNumbers } from "@/features/work/issue-key";

/** Code is quoted, not said: `@override` in an example calls nobody. */
const withoutCode = (markdown: string) =>
  markdown.replace(/^ {0,3}(```|~~~)[^]*?(?:^ {0,3}\1|$(?![^]))/gm, "").replace(/`[^`\n]*`/g, "");

/** The @ of an email address or a web address has something before it, so it doesn't count. */
export const HANDLE_IN_TEXT = /(?<![\w.@/-])@([a-z0-9_](?:[a-z0-9._-]*[a-z0-9_])?)/gi;

/** The handles and issue numbers a text names. Some may not exist. */
export const findMentions = (markdown: string) => {
  const text = withoutCode(markdown);
  const handles = [...text.matchAll(HANDLE_IN_TEXT)].flatMap(([, handle]) => handle?.toLowerCase() ?? []);
  return { handles: [...new Set(handles)], numbers: findIssueNumbers(text) };
};

type WrittenText = { issueId: string; /** Null for the description. */ commentId: string | null; markdown: string };

/** Call it in the transaction that saves the text. A name nobody has stays plain text. */
export const saveMentions = async (tx: WorkTransaction, { issueId, commentId, markdown }: WrittenText) => {
  const { handles, numbers } = findMentions(markdown);
  const members = handles.length
    ? await tx.member.findMany({ where: { handle: { in: handles } }, select: { id: true } })
    : [];
  const issues = numbers.length
    ? await tx.issue.findMany({ where: { number: { in: numbers }, id: { not: issueId } }, select: { id: true } })
    : [];

  await tx.mention.deleteMany({ where: { issueId, commentId } });
  await tx.mention.createMany({
    data: [
      ...members.map(({ id }) => ({ issueId, commentId, memberId: id })),
      ...issues.map(({ id }) => ({ issueId, commentId, targetIssueId: id })),
    ],
  });
};
