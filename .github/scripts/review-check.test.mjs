import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { decide, readComment, readRejection, readResolution, sameChanges } from "./review-check.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const BASE = "c".repeat(40);

const comment = (title, commit = HEAD, author_association = "COLLABORATOR") => ({
  author_association,
  body: `**Automated review: ${title}**\n- Checked: the tests\n\nReviewed commit: ${commit} on ${BASE}`,
});
const rejection = (reason, commit = HEAD, login = "maya", author_association = "OWNER") => ({
  author_association,
  user: { login },
  body: `**Review rejected**\n\n${reason}\n\nRejected commit: ${commit}`,
});
const resolution = (reason, commit = HEAD, login = "maya", author_association = "OWNER") => ({
  author_association,
  user: { login },
  body: `**Review resolved**\n\n${reason}\n\nResolved commit: ${commit}`,
});
const review = (state, login = "sam", commit_id = HEAD, author_association = "COLLABORATOR") => ({
  state,
  commit_id,
  submitted_at: "2026-12-10T12:00:00Z",
  author_association,
  user: { login },
});
const stateOf = ({ reviews = [], comments = [], baseChangedAt }) =>
  decide({ author: "maya", reviews, comments, baseChangedAt, isCurrent: (commit) => commit === HEAD }).state;

test("waits until someone has reviewed", () => {
  assert.equal(stateOf({}), "pending");
  assert.equal(stateOf({ comments: [{ author_association: "MEMBER", body: "good to merge" }] }), "pending");
  assert.equal(stateOf({ reviews: [review("COMMENTED")] }), "pending");
});

test("an automated review of this version passes, also when the owner decides", () => {
  assert.equal(stateOf({ comments: [comment("good to merge")] }), "success");
  assert.equal(stateOf({ comments: [comment("no problem found, needs the owner")] }), "success");
});

test("an automated review of an older version doesn't count", () => {
  assert.equal(stateOf({ comments: [comment("good to merge", OLD)] }), "pending");
});

test("the last automated review counts", () => {
  assert.equal(stateOf({ comments: [comment("good to merge"), comment("needs a fix")] }), "failure");
  assert.equal(stateOf({ comments: [comment("needs a fix", OLD), comment("good to merge")] }), "success");
});

test("the author can reject a needs-a-fix review of this version", () => {
  assert.equal(
    stateOf({ comments: [comment("needs a fix"), rejection("The dashboard client is a later launch step.")] }),
    "success",
  );
  assert.equal(
    decide({
      author: "maya",
      reviews: [],
      comments: [comment("needs a fix"), rejection("Out of scope for this hosting change.")],
      isCurrent: (commit) => commit === HEAD,
    }).description,
    "Author rejected the review",
  );
});

test("a rejection needs the author, a reason, and the current commit", () => {
  assert.equal(stateOf({ comments: [comment("needs a fix"), rejection("No.", HEAD, "sam")] }), "failure");
  assert.equal(stateOf({ comments: [comment("needs a fix"), rejection("")] }), "failure");
  assert.equal(stateOf({ comments: [comment("needs a fix"), rejection("Out of scope.", OLD)] }), "pending");
  assert.equal(
    stateOf({
      comments: [comment("needs a fix"), rejection("Out of scope."), comment("needs a fix")],
    }),
    "failure",
  );
  assert.equal(readRejection("Looks fine"), null);
  assert.deepEqual(readRejection(`**Review rejected**\n\nOut of scope.\n\nRejected commit: \`${HEAD}\``), {
    commit: HEAD,
    reason: "Out of scope.",
  });
});

test("the author can resolve a needs-a-fix review after a later change", () => {
  assert.equal(
    stateOf({
      comments: [comment("needs a fix", OLD), resolution("Stopped the production photo lookup from deleting the bucket.")],
    }),
    "success",
  );
  assert.equal(
    decide({
      author: "maya",
      reviews: [],
      comments: [comment("needs a fix", OLD), resolution("Kept main's alerting notes and added the production lines.")],
      isCurrent: (commit) => commit === HEAD,
    }).description,
    "Author resolved the review",
  );
});

test("a resolution needs a later change, the author, a reason, and the current commit", () => {
  assert.equal(stateOf({ comments: [comment("needs a fix"), resolution("Fixed the bucket lookup.")] }), "failure");
  assert.equal(stateOf({ comments: [comment("needs a fix", OLD), resolution("Fixed it.", HEAD, "sam")] }), "failure");
  assert.equal(stateOf({ comments: [comment("needs a fix", OLD), resolution("")] }), "failure");
  assert.equal(stateOf({ comments: [comment("needs a fix", OLD), resolution("Fixed the bucket lookup.", OLD)] }), "pending");
  assert.equal(
    stateOf({
      comments: [comment("needs a fix", OLD), resolution("Fixed the bucket lookup."), comment("needs a fix")],
    }),
    "failure",
  );
  assert.equal(
    stateOf({
      comments: [comment("needs a fix"), rejection("Out of scope."), resolution("Fixed the bucket lookup.")],
    }),
    "failure",
  );
  assert.equal(readResolution("Looks fine"), null);
  assert.deepEqual(readResolution(`**Review resolved**\n\nFixed the bucket lookup.\n\nResolved commit: \`${HEAD}\``), {
    commit: HEAD,
    reason: "Fixed the bucket lookup.",
  });
});

test("a stranger's comment or approval doesn't count", () => {
  assert.equal(stateOf({ comments: [comment("good to merge", HEAD, "NONE")] }), "pending");
  assert.equal(stateOf({ comments: [comment("good to merge", HEAD, "CONTRIBUTOR")] }), "pending");
  assert.equal(stateOf({ reviews: [review("APPROVED", "eve", HEAD, "NONE")] }), "pending");
});

test("an approval of this version by someone else passes", () => {
  assert.equal(stateOf({ reviews: [review("APPROVED")] }), "success");
  assert.equal(stateOf({ reviews: [review("APPROVED"), review("COMMENTED")] }), "success");
  assert.equal(stateOf({ reviews: [review("APPROVED", "maya")] }), "pending");
  assert.equal(stateOf({ reviews: [review("APPROVED", "sam", OLD)] }), "pending");
  assert.equal(stateOf({ reviews: [review("DISMISSED")] }), "pending");
});

test("an approval ends when the base changes", () => {
  assert.equal(stateOf({ reviews: [review("APPROVED")], baseChangedAt: "2026-12-10T12:00:01Z" }), "pending");
  assert.equal(stateOf({ reviews: [review("APPROVED")], baseChangedAt: "2026-12-10T11:59:59Z" }), "success");
  assert.equal(stateOf({ reviews: [review("APPROVED")], baseChangedAt: "" }), "success");
});

test("a person's request for changes stands until they approve", () => {
  assert.equal(stateOf({ reviews: [review("CHANGES_REQUESTED")], comments: [comment("good to merge")] }), "failure");
  assert.equal(stateOf({ reviews: [review("CHANGES_REQUESTED"), review("APPROVED", "kim")] }), "failure");
  assert.equal(stateOf({ reviews: [review("CHANGES_REQUESTED"), review("APPROVED")] }), "success");
});

test("a review comment needs a verdict and the full hashes of the commit and its base", () => {
  assert.equal(readComment("Looks good"), null);
  assert.deepEqual(
    readComment(`**Automated review, second look: good to merge**\nReviewed commit: \`${HEAD}\` on \`${BASE}\``),
    {
      verdict: "good to merge",
      commit: HEAD,
      base: BASE,
    },
  );
  assert.equal(
    stateOf({ comments: [{ author_association: "OWNER", body: "**Automated review: good to merge**" }] }),
    "pending",
  );
  assert.equal(stateOf({ comments: [comment("good to merge", "abc1234")] }), "pending");
  const noBase = `**Automated review: good to merge**\nReviewed commit: ${HEAD}`;
  assert.equal(stateOf({ comments: [{ author_association: "OWNER", body: noBase }] }), "pending");
});

// Real commits, because the rule about later commits is git's.
let folder;
const git = (...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
const commit = (file, text) => {
  writeFileSync(join(folder, file), text);
  git("add", file);
  git("commit", "-qm", file);
  return git("rev-parse", "HEAD");
};
const same = (...args) => {
  const home = process.cwd();
  process.chdir(folder);
  try {
    return sameChanges(...args);
  } finally {
    process.chdir(home);
  }
};

before(() => {
  folder = mkdtempSync(join(tmpdir(), "review-check-"));
  git("init", "-qb", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  commit("app.txt", "one\ntwo\nthree\n");
});
after(() => rmSync(folder, { recursive: true, force: true }));

test("an update from main keeps the review, a new change doesn't", () => {
  git("checkout", "-qb", "feature");
  const reviewed = commit("feature.txt", "new\n");
  git("checkout", "-q", "main");
  commit("other.txt", "main moved\n");
  git("checkout", "-q", "feature");
  git("merge", "-q", "--no-edit", "main");
  assert.equal(same("main", reviewed, git("rev-parse", "HEAD")), true);
  assert.equal(same("main", reviewed, commit("feature.txt", "changed\n")), false);
});

test("the next layer of a stack keeps its review when the lower one is squashed", () => {
  git("checkout", "-qb", "lower", "main");
  commit("lower.txt", "lower\n");
  git("checkout", "-qb", "upper");
  const reviewed = commit("upper.txt", "upper\n");
  const base = git("rev-parse", "lower");
  assert.equal(same("lower", reviewed, reviewed, base), true);
  // On main, the pull request also has the changes of the lower layer.
  assert.equal(same("main", reviewed, reviewed, base), false);
  git("checkout", "-q", "main");
  git("merge", "-q", "--squash", "lower");
  git("commit", "-qm", "lower");
  assert.equal(same("main", reviewed, reviewed, base), true);
  git("checkout", "-q", "upper");
  git("merge", "-q", "--no-edit", "main");
  assert.equal(same("main", reviewed, git("rev-parse", "HEAD"), base), true);
});

test("an update that had to solve a conflict needs a new look", () => {
  git("checkout", "-qb", "clash", "main");
  const reviewed = commit("app.txt", "one\nfeature\nthree\n");
  git("checkout", "-q", "main");
  commit("app.txt", "one\nmain\nthree\n");
  git("checkout", "-q", "clash");
  assert.throws(() => git("merge", "-q", "main"));
  assert.equal(same("main", reviewed, commit("app.txt", "one\nboth\nthree\n")), false);
  // Before that, it can't be merged, but it is still what was reviewed.
  assert.equal(same("main", reviewed, reviewed), true);
});

test("an unknown commit needs a new look", () => {
  assert.equal(same("main", OLD, git("rev-parse", "main")), false);
});
