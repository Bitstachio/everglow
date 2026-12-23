import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { decide, readComment, sameChanges } from "./review-check.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);

const comment = (title, commit = HEAD, author_association = "COLLABORATOR") => ({
  author_association,
  body: `**Automated review: ${title}**\n- Checked: the tests\n\nReviewed commit: ${commit}`,
});
const review = (state, login = "sam", commit_id = HEAD, author_association = "COLLABORATOR") => ({
  state,
  commit_id,
  author_association,
  user: { login },
});
const stateOf = ({ reviews = [], comments = [] }) =>
  decide({ author: "maya", reviews, comments, isCurrent: (commit) => commit === HEAD }).state;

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

test("a person's request for changes stands until they approve", () => {
  assert.equal(stateOf({ reviews: [review("CHANGES_REQUESTED")], comments: [comment("good to merge")] }), "failure");
  assert.equal(stateOf({ reviews: [review("CHANGES_REQUESTED"), review("APPROVED", "kim")] }), "failure");
  assert.equal(stateOf({ reviews: [review("CHANGES_REQUESTED"), review("APPROVED")] }), "success");
});

test("a review comment needs a verdict and a full commit hash", () => {
  assert.equal(readComment("Looks good"), null);
  assert.deepEqual(readComment(`**Automated review, second look: good to merge**\nReviewed commit: \`${HEAD}\``), {
    verdict: "good to merge",
    commit: HEAD,
  });
  assert.equal(stateOf({ comments: [{ author_association: "OWNER", body: "**Automated review: good to merge**" }] }), "pending");
  assert.equal(stateOf({ comments: [comment("good to merge", "abc1234")] }), "pending");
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
  git("checkout", "-q", "main");
  git("merge", "-q", "--squash", "lower");
  git("commit", "-qm", "lower");
  git("checkout", "-q", "upper");
  git("merge", "-q", "--no-edit", "main");
  assert.equal(same("main", reviewed, git("rev-parse", "HEAD")), true);
});

test("an update that had to solve a conflict needs a new look", () => {
  git("checkout", "-qb", "clash", "main");
  const reviewed = commit("app.txt", "one\nfeature\nthree\n");
  git("checkout", "-q", "main");
  commit("app.txt", "one\nmain\nthree\n");
  git("checkout", "-q", "clash");
  assert.throws(() => git("merge", "-q", "main"));
  assert.equal(same("main", reviewed, commit("app.txt", "one\nboth\nthree\n")), false);
});

test("an unknown commit needs a new look", () => {
  assert.equal(same("main", OLD, git("rev-parse", "main")), false);
});
