import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const ROOT = new URL("../../", import.meta.url);
const GUIDE = ".context/repeat-mistakes.md";
const NOTHING_YET = /^Nothing yet, \[EV-\d+\]\(\S+\)$/;

/** The table's rows. The first two lines with a "|" are its head. */
const readRows = (guide) =>
  guide
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => {
      const [mistake, prs, stops] = line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
      return { mistake, prs, stops };
    });

/** What is wrong with "What stops it now". Each `file` is followed by the `names` of the rules or tests in it. */
const problemsOf = (stops) => {
  if (NOTHING_YET.test(stops)) return [];

  const checks = [];
  for (const [, code] of stops.matchAll(/`([^`]+)`/g)) {
    if (/^\S+\/\S+\.\w+$/.test(code)) checks.push({ file: code, names: [] });
    else if (checks.length === 0) return [`"${code}" has no file before it`];
    else checks.at(-1).names.push(code);
  }
  if (checks.length === 0) return ["names no file and no issue"];

  return checks.flatMap(({ file, names }) => {
    const path = new URL(file, ROOT);
    if (!existsSync(path)) return [`${file} does not exist`];
    if (names.length === 0) return [`${file} needs the name of its rule or test`];
    const text = readFileSync(path, "utf8");
    return names.filter((name) => !text.includes(name)).map((name) => `${file} has no "${name}"`);
  });
};

test("what stops each repeated mistake still exists", () => {
  const rows = readRows(readFileSync(new URL(GUIDE, ROOT), "utf8"));
  assert.ok(rows.length > 0, `${GUIDE} has no rows`);
  assert.deepEqual(
    rows.flatMap(({ mistake, stops }) => problemsOf(stops).map((problem) => `${mistake}: ${problem}`)),
    [],
  );
});

test("each row names at least two PRs", () => {
  for (const { mistake, prs } of readRows(readFileSync(new URL(GUIDE, ROOT), "utf8"))) {
    assert.ok(new Set(prs.match(/#\d+/g)).size >= 2, mistake);
  }
});

test("a missing file or name is a problem", () => {
  const lint = "mobile/eslint.config.js";
  assert.deepEqual(problemsOf(`\`${lint}\`, \`no-var\``), []);
  assert.deepEqual(problemsOf(`\`${lint}\`, \`no-such-rule\``), [`${lint} has no "no-such-rule"`]);
  assert.deepEqual(problemsOf("`mobile/gone.test.ts`, `a test`"), ["mobile/gone.test.ts does not exist"]);
  assert.deepEqual(problemsOf(`\`${lint}\``), [`${lint} needs the name of its rule or test`]);
  assert.deepEqual(problemsOf("`no-var`"), ['"no-var" has no file before it']);
  assert.deepEqual(problemsOf("We are careful now"), ["names no file and no issue"]);
  assert.deepEqual(problemsOf("Nothing yet"), ["names no file and no issue"]);
});
