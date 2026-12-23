#!/usr/bin/env node
// Decides whether a pull request was reviewed in its current version. Prints a
// commit status as JSON; .github/workflows/review-check.yml posts it as "Review".
//
// Two things count as a review:
//   - an approval on GitHub by someone other than the author
//   - a comment by someone with access to the repository that starts with
//     "**Automated review" and has a line "Reviewed commit: <full hash>"
// A review counts for later commits only if they change nothing: merging the
// reviewed commit into the base has to give the same files as merging the head.
//
// It catches a forgotten review. It can't stop someone with write access who
// wants to get around it.
//
// Usage: node review-check.mjs <pull.json> <reviews.json> <comments.json>
//   Run it in a clone that has the base branch. The last two files are pages
//   from `gh api --paginate --slurp`.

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
  const commit = /^Reviewed commit: `?([0-9a-f]{40})`?\s*$/m.exec(body)?.[1];
  return { verdict, commit };
};

/** @param isCurrent whether a commit has the same changes as the head */
export const decide = ({ author, reviews, comments, isCurrent }) => {
  // The last word of each person. A plain comment doesn't take back an approval.
  const people = new Map();
  for (const review of reviews) {
    if (!TRUSTED.includes(review.author_association) || review.user?.login === author) continue;
    if (review.state !== "COMMENTED") people.set(review.user?.login, review);
  }
  const said = [...people.values()];
  if (said.some((review) => review.state === "CHANGES_REQUESTED")) return refused("A reviewer asked for changes");
  if (said.some((review) => review.state === "APPROVED" && isCurrent(review.commit_id))) return passed("Approved");

  const last = comments
    .filter((comment) => TRUSTED.includes(comment.author_association))
    .map((comment) => readComment(comment.body ?? ""))
    .filter(Boolean)
    .at(-1);
  if (!last) return waiting(said.length > 0 ? "Changed since the last review" : "Waiting for a review");
  if (last.verdict === "needs a fix") return refused("The last review found something to fix");
  if (!last.verdict || !last.commit) return waiting("The last review has no verdict or no reviewed commit");
  if (!isCurrent(last.commit)) return waiting("Changed since the last review");
  return passed(last.verdict === "needs the owner" ? "Reviewed; the owner decides" : "Reviewed");
};

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** The files after merging a commit into the base; null on a conflict or an unknown commit. */
export const mergedFiles = (base, commit) => {
  try {
    return git("merge-tree", "--write-tree", base, commit);
  } catch {
    return null;
  }
};

export const sameChanges = (base, reviewed, head) => {
  if (reviewed === head) return true;
  const files = mergedFiles(base, reviewed);
  return files !== null && files === mergedFiles(base, head);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pull, reviews, comments] = process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, "utf8")));
  const base = `origin/${pull.base.ref}`;
  const isCurrent = (commit) => {
    // A commit that was replaced by a force-push isn't in the clone yet.
    try {
      git("fetch", "--quiet", "origin", commit);
    } catch {
      return false;
    }
    return sameChanges(base, commit, pull.head.sha);
  };
  const status = decide({ author: pull.user.login, reviews: reviews.flat(), comments: comments.flat(), isCurrent });
  process.stdout.write(JSON.stringify({ context: "Review", ...status }));
}
