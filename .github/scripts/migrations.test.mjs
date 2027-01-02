import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const MIGRATIONS = new URL("../../api/prisma/migrations/", import.meta.url);
// The newest migration from before this check. An applied migration is never edited.
const LAST_UNCHECKED = "20261228120000_add_report_replaced_reason";
// In the middle of a migration, these split it into parts that succeed or fail alone.
const ENDS_OR_STARTS = /^(BEGIN|START|COMMIT|END|ROLLBACK|ABORT)\b/i;
const REASON = /^-- No transaction: \S/m;

/** The statements of a file. Comments, texts, quoted names and function bodies can hold a ";" too. */
const statementsOf = (sql) =>
  sql
    .replace(/--.*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"[^"]*"|(\$\w*\$)[\s\S]*?\1/g, (part) =>
      /^(--|\/\*)/.test(part) ? " " : "x",
    )
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);

/** Whether a migration that fails halfway leaves nothing behind, or says why it can't. */
const isSafe = (sql) => {
  const statements = statementsOf(sql);
  if (statements.length < 2 || REASON.test(sql)) return true;
  const [first, last] = [statements[0], statements.at(-1)];
  return (
    /^BEGIN$/i.test(first) && /^COMMIT$/i.test(last) && !statements.slice(1, -1).some((s) => ENDS_OR_STARTS.test(s))
  );
};

test("a new migration with several statements is one transaction", () => {
  const unsafe = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name > LAST_UNCHECKED)
    .map((entry) => entry.name)
    .filter((name) => !isSafe(readFileSync(new URL(`${name}/migration.sql`, MIGRATIONS), "utf8")));
  assert.deepEqual(
    unsafe,
    [],
    'Prisma runs the statements one by one, so a failure leaves the first ones behind. Write exactly "BEGIN;" before all of them and "COMMIT;" after all of them, or "-- No transaction: <why>".',
  );
});

test("statements are counted as Postgres counts them", () => {
  const one = `-- a; b\n/* c; */ CREATE FUNCTION "f;"() RETURNS text AS $$ BEGIN; RETURN 'x;'; END; $$ LANGUAGE plpgsql;`;
  assert.equal(statementsOf(one).length, 1);
  assert.equal(statementsOf(`SELECT 'it''s; one'; SELECT 2;\n-- end;`).length, 2);
});

test("only a whole transaction or a reason makes several statements safe", () => {
  const two = `CREATE TABLE "a" ();\nCREATE TABLE "b" ();`;
  assert.equal(isSafe(`CREATE TABLE "a" ();`), true);
  assert.equal(isSafe(`-- About it.\nBEGIN;\n${two}\nCOMMIT;\n`), true);
  assert.equal(isSafe(`-- No transaction: an index can't be built CONCURRENTLY in one.\n${two}`), true);
  assert.equal(isSafe(two), false);
  assert.equal(isSafe(`-- Prisma runs a file in one transaction.\n${two}`), false);
  assert.equal(isSafe(`BEGIN;\n${two}`), false);
  assert.equal(isSafe(`CREATE TABLE "c" ();\nBEGIN;\n${two}\nCOMMIT;`), false);
  assert.equal(isSafe(`-- No transaction:\n${two}`), false);
  for (const middle of ["BEGIN;", "COMMIT;", "ROLLBACK;", "COMMIT;\nBEGIN;", "end transaction;"]) {
    assert.equal(isSafe(`BEGIN;\n${two}\n${middle}\n${two}\nCOMMIT;`), false, middle);
  }
});
