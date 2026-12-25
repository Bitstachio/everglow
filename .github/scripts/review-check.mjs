#!/usr/bin/env node
// Decides whether a pull request was reviewed in its current version. Prints a
// commit status as JSON; .github/workflows/review-check.yml posts it as "Review".
//
// Two things count as a review:
//   - an approval on GitHub by someone other than the author
//   - a comment by someone with access to the repository that starts with
//     "**Automated review" and has a line "Reviewed commit: <hash> on <hash of the base>"
// After a review that asks for a fix, the author may reject it with a comment
// that starts with "**Review rejected", gives a reason, and names the commit.
// After a later change, the author may instead resolve it with a comment that
// starts with "**Review resolved", says what changed, and names the commit.
// A review counts for later commits only if they change nothing: putting the
// reviewed changes on the base has to give the same files as merging the head.
// A new base can bring in changes nobody looked at. The comment says which base
// was reviewed; an approval doesn't, so it ends when the base changes.
//
// It catches a forgotten review. It can't stop someone with write access who
// wants to get around it.
//
// Usage: node review-check.mjs <pull.json> <reviews.json> <comments.json> [<time>]
//   Run it in a clone that has the base branch. The last two files are pages
//   from `gh api --paginate --slurp`; the time is when the base last changed.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The repository is public, so anyone can write a comment that looks like a review.
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];

const waiting = (description) => ({ state: "pending", description });
const refused = (description) => ({ state: "failure", description });
const passed = (description) => ({ state: "success", description });

/** The verdict and commit of an automated review comment; null for any other comment. */
export const readComment = (body) => {
  const [title] = body.split("\n");
  if (!/^\*\*Automated review\b/.test(title)) return null;
  const verdict = ["needs a fix", "needs the owner", "good to merge"].find((words) => title.includes(words));
  const [, commit, base] = /^Reviewed commit: `?([0-9a-f]{40})`? on `?([0-9a-f]{40})`?\s*$/m.exec(body) ?? [];
  return { verdict, commit, base };
};

/** The commit and reason of an author's reply to a needs-a-fix review; null for any other comment. */
const readAuthorReply = (body, title, commitLine) => {
  const [first, ...rest] = (body ?? "").split("\n");
  if (first.trim() !== title) return null;
  const [, commit] = new RegExp(`^${commitLine}: \`?([0-9a-f]{40})\`?\\s*$`, "m").exec(body) ?? [];
  const reason = rest
    .filter((line) => !new RegExp(`^${commitLine}:`).test(line))
    .join("\n")
    .trim();
  return { commit, reason };
};

export const readRejection = (body) => readAuthorReply(body, "**Review rejected**", "Rejected commit");
export const readResolution = (body) => readAuthorReply(body, "**Review resolved**", "Resolved commit");

/**
 * @param isCurrent whether a commit, reviewed on a base, has the same changes as the head
 * @param baseChangedAt when the pull request last got another base, if it ever did
 */
export const decide = ({ author, reviews, comments, isCurrent, baseChangedAt = "" }) => {
  // The last word of each person. A plain comment doesn't take back an approval.
  const people = new Map();
  for (const review of reviews) {
    if (!TRUSTED.includes(review.author_association) || review.user?.login === author) continue;
    if (review.state !== "COMMENTED") people.set(review.user?.login, review);
  }
  const said = [...people.values()];
  if (said.some((review) => review.state === "CHANGES_REQUESTED")) return refused("A reviewer asked for changes");
  const approves = (review) =>
    review.state === "APPROVED" && review.submitted_at > baseChangedAt && isCurrent(review.commit_id);
  if (said.some(approves)) return passed("Approved");

  const trusted = comments.filter((comment) => TRUSTED.includes(comment.author_association));
  const lastReviewAt = trusted.findLastIndex((comment) => readComment(comment.body ?? ""));
  const last = lastReviewAt === -1 ? null : readComment(trusted[lastReviewAt].body ?? "");
  if (!last) return waiting(said.length > 0 ? "Changed since the last review" : "Waiting for a review");
  if (last.verdict === "needs a fix") {
    const reply = trusted
      .slice(lastReviewAt + 1)
      .filter((comment) => comment.user?.login === author)
      .map((comment) => {
        const rejection = readRejection(comment.body ?? "");
        if (rejection?.reason && rejection.commit) return { kind: "rejected", ...rejection };
        const resolution = readResolution(comment.body ?? "");
        if (resolution?.reason && resolution.commit) return { kind: "resolved", ...resolution };
        return null;
      })
      .filter(Boolean)
      .at(-1);
    if (!reply) return refused("The last review found something to fix");
    if (!isCurrent(reply.commit)) {
      return waiting(
        reply.kind === "resolved"
          ? "Changed since the author resolved the review"
          : "Changed since the author rejected the review",
      );
    }
    if (reply.kind === "rejected") return passed("Author rejected the review");
    // Resolving the same version the review asked to fix is not a fix.
    if (!last.commit || isCurrent(last.commit, last.base)) return refused("The last review found something to fix");
    return passed("Author resolved the review");
  }
  if (!last.verdict || !last.commit) return waiting("The last review lacks a verdict, a commit or a base");
  if (!isCurrent(last.commit, last.base)) return waiting("Changed since the last review");
  return passed(last.verdict === "needs the owner" ? "Reviewed; the owner decides" : "Reviewed");
};

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** Whether merging the head into the base brings only what was reviewed. False on a conflict or an unknown commit. */
export const sameChanges = (base, reviewed, head, reviewedBase = base) => {
  try {
    const start = git("merge-base", reviewedBase, reviewed);
    if (reviewed === head && start === git("merge-base", base, head)) return true;
    const files = git("merge-tree", "--write-tree", `--merge-base=${start}`, base, reviewed);
    return files === git("merge-tree", "--write-tree", base, head);
  } catch {
    return false;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pull, reviews, comments] = process.argv.slice(2, 5).map((file) => JSON.parse(readFileSync(file, "utf8")));
  const base = `origin/${pull.base.ref}`;
  const isCurrent = (commit, reviewedBase) => {
    // A commit that was replaced by a force-push, or whose branch is gone, isn't in the clone yet.
    try {
      git("fetch", "--quiet", "origin", commit, ...(reviewedBase ? [reviewedBase] : []));
    } catch {
      return false;
    }
    return sameChanges(base, commit, pull.head.sha, reviewedBase);
  };
  const status = decide({
    author: pull.user.login,
    reviews: reviews.flat(),
    comments: comments.flat(),
    isCurrent,
    baseChangedAt: process.argv[5],
  });
  process.stdout.write(JSON.stringify({ context: "Review", ...status }));
}
