import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addComment, deleteComment } from "@/features/work/comments";
import { inWorkTransaction, withWorkDatabase, type WorkTransaction } from "@/features/work/database";
import { addAgent, addIssue, addPerson } from "@/features/work/testing/samples";

// What a script or an import could write straight into the database. The dashboard's own functions refuse all of it
// earlier and in better words.

const numberOf = (key: string) => Number(key.slice("EV-".length));

const setUp = async () => {
  const sam = await addPerson();
  const claude = await addAgent(sam);
  const issue = await addIssue(sam, { title: "One" });
  const other = await addIssue(sam, { title: "Other" });
  const closed = await addIssue(sam, { title: "Closed", status: "DONE" });
  const comment = await addComment(sam, issue.key, { body: "Hello" });
  const [number, otherNumber, closedNumber] = [issue, other, closed].map(({ key }) => numberOf(key)) as [
    number,
    number,
    number,
  ];
  return { sam, claude, issue, comment, number, otherNumber, closedNumber };
};
type Rows = Awaited<ReturnType<typeof setUp>>;

/** Runs SQL the way a script would, and gives the name of the rule that refused it. */
const refusedBy = async (sql: (rows: Rows) => string[], rows: Rows) => {
  try {
    await inWorkTransaction(async (tx) => {
      for (const statement of sql(rows)) await tx.$executeRawUnsafe(statement);
    });
    return null;
  } catch (error) {
    return /\b\w+_check\b/.exec(JSON.stringify(error, Object.getOwnPropertyNames(error)))?.[0] ?? String(error);
  }
};

const issueId = (number: number) => `(SELECT "id" FROM "Issue" WHERE "number" = ${number})`;
const setIssue = (values: string) => (rows: Rows) => [`UPDATE "Issue" SET ${values} WHERE "number" = ${rows.number}`];
const block = (waiting: number, blocker: number) =>
  `INSERT INTO "IssueBlock" ("issueId", "blockedById") VALUES (${issueId(waiting)}, ${issueId(blocker)})`;
const putUnder = (child: number, parent: number) =>
  `UPDATE "Issue" SET "parentId" = ${issueId(parent)} WHERE "number" = ${child}`;
const activity = (actorId: string, actingForId: string | null) => (rows: Rows) => [
  `INSERT INTO "Activity" ("id", "issueId", "kind", "data", "actorId", "actingForId", "createdAt")
   VALUES (gen_random_uuid(), ${issueId(rows.number)}, 'CREATED', '{}', '${actorId}',
     ${actingForId ? `'${actingForId}'` : "NULL"}, now())`,
];

describe("the database refuses", () => {
  it.each<[string, string, (rows: Rows) => string[]]>([
    ["an empty title", "Issue_title_check", setIssue(`"title" = ''`)],
    ["a title that is too long", "Issue_title_length_check", setIssue(`"title" = repeat('a', 201)`)],
    ["a description of megabytes", "Issue_description_length_check", setIssue(`"description" = repeat('a', 5000000)`)],
    ["version 0 of an issue", "Issue_version_check", setIssue(`"version" = 0`)],
    ["an issue below number 1", "Issue_number_check", setIssue(`"number" = 0`)],
    ["a comment without text", "Comment_body_check", () => [`UPDATE "Comment" SET "body" = E' \\n'`]],
    [
      "a comment that is too long",
      "Comment_body_length_check",
      () => [`UPDATE "Comment" SET "body" = repeat('a', 20001)`],
    ],
    ["a deleted comment that keeps its text", "Comment_body_check", () => [`UPDATE "Comment" SET "deletedAt" = now()`]],
    ["version 0 of a comment", "Comment_version_check", () => [`UPDATE "Comment" SET "version" = 0`]],
    [
      "an open issue put under a closed one",
      "Issue_parent_check",
      ({ number, closedNumber }) => [putUnder(number, closedNumber)],
    ],
    [
      "closing an issue that has an open one",
      "Issue_parent_check",
      ({ number, otherNumber }) => [
        putUnder(number, otherNumber),
        `UPDATE "Issue" SET "status" = 'CANCELED' WHERE "number" = ${otherNumber}`,
      ],
    ],
    [
      "a new open issue under a closed one",
      "Issue_new_parent_check",
      ({ closedNumber }) => [
        `INSERT INTO "Issue" ("id", "title", "description", "status", "priority", "typeId", "areaId", "createdById",
           "createdAt", "updatedAt", "parentId")
         SELECT gen_random_uuid(), 'New', '', 'TODO', 'NONE', "typeId", "areaId", "createdById", now(), now(),
           ${issueId(closedNumber)} FROM "Issue" WHERE "number" = ${closedNumber}`,
      ],
    ],
    [
      "two issues that block each other",
      "IssueBlock_loop_check",
      ({ number, otherNumber }) => [block(number, otherNumber), block(otherNumber, number)],
    ],
    [
      "two issues that are part of each other",
      "Issue_loop_check",
      ({ number, otherNumber }) => [putUnder(number, otherNumber), putUnder(otherNumber, number)],
    ],
    [
      "an issue that waits for the one it is part of",
      "Issue_loop_check",
      ({ number, otherNumber }) => [putUnder(number, otherNumber), block(number, otherNumber)],
    ],
    ["a change by an agent for nobody", "Activity_maker_check", (rows) => activity(rows.claude.id, null)(rows)],
    ["a change by a person for another", "Activity_maker_check", (rows) => activity(rows.sam.id, rows.sam.id)(rows)],
    [
      "a change by an agent for an agent",
      "Activity_maker_check",
      (rows) => activity(rows.claude.id, rows.claude.id)(rows),
    ],
    [
      "an issue by an agent for nobody",
      "Issue_maker_check",
      (rows) => setIssue(`"createdById" = '${rows.claude.id}'`)(rows),
    ],
    [
      "a comment by an agent for nobody",
      "Comment_maker_check",
      ({ claude }) => [`UPDATE "Comment" SET "authorId" = '${claude.id}'`],
    ],
    [
      "a connection for an agent",
      "AgentConnection_maker_check",
      () => [`UPDATE "AgentConnection" SET "personId" = "agentId"`],
    ],
    [
      "a connection whose agent is a person",
      "AgentConnection_maker_check",
      () => [`UPDATE "AgentConnection" SET "agentId" = "personId"`],
    ],
    [
      "a person who becomes an agent",
      "Member_kind_check",
      ({ sam }) => [
        `UPDATE "Member" SET "kind" = 'AGENT', "access" = NULL, "authSubject" = NULL WHERE "id" = '${sam.id}'`,
      ],
    ],
  ])("%s", async (_, rule, sql) => {
    expect(await refusedBy(sql, await setUp())).toBe(rule);
  });

  it("a loop through many issues", async () => {
    const { sam } = await setUp();
    const numbers: number[] = [];
    for (let count = 0; count < 6; count++) numbers.push(numberOf((await addIssue(sam)).key));
    const link = (from: number, to: number, at: number) => (at % 2 ? block(from, to) : putUnder(to, from));
    const chain = numbers.slice(1).map((number, at) => link(numbers[at]!, number, at));
    expect(await refusedBy(() => chain, {} as Rows)).toBeNull();
    expect(await refusedBy(() => [block(numbers.at(-1)!, numbers[0]!)], {} as Rows)).toBe("IssueBlock_loop_check");
  });
});

describe("the database allows", () => {
  it("texts as long as the dashboard does, also of characters that count twice in it", async () => {
    const sam = await addPerson();
    const { key } = await addIssue(sam, { title: "👍".repeat(100), description: "é".repeat(50_000) });
    const { id, version } = await addComment(sam, key, { body: "é".repeat(20_000) });
    await expect(deleteComment(sam, id, { version })).resolves.toBeUndefined();
  });

  it("writing issues in any order, as long as all is well at the end", async () => {
    const rows = await setUp();
    const { number, closedNumber } = rows;
    const sql = [
      putUnder(number, closedNumber),
      `UPDATE "Issue" SET "status" = 'DUPLICATE' WHERE "number" = ${number}`,
    ];
    expect(await refusedBy(() => sql, rows)).toBeNull();
  });
});

describe("the migration that adds these rules", () => {
  const migration = readFileSync("prisma/migrations/20261224000000_rules_for_scripts/migration.sql", "utf8");
  const constraints = [...migration.matchAll(/\('(Issue|Comment)', '(\w+_check)'/g)];
  const functions = [...migration.matchAll(/CREATE FUNCTION ("\w+")/g)].map(([, name]) => name);
  /** Dropped again at its end. */
  const lasting = functions.filter((name) => !migration.includes(`DROP FUNCTION ${name}`));

  class Undo extends Error {}

  /** Takes the rules away, lets `spoil` write what it wants, and runs the migration. All of it is undone afterwards. */
  const migrateOver = async (spoil: (tx: WorkTransaction) => Promise<unknown>) => {
    let message = "";
    await withWorkDatabase((db) =>
      db.$transaction(
        async (tx) => {
          for (const name of lasting) await tx.$executeRawUnsafe(`DROP FUNCTION ${name} CASCADE`);
          for (const [, table, name] of constraints) {
            await tx.$executeRawUnsafe(`ALTER TABLE "${table}" DROP CONSTRAINT "${name}"`);
          }
          await spoil(tx);
          await tx.$executeRawUnsafe(migration).catch((error: Error) => {
            message = error.message;
          });
          throw new Undo();
        },
        { timeout: 30_000 },
      ),
    ).catch((error: unknown) => {
      if (!(error instanceof Undo)) throw error;
    });
    return message;
  };

  it("passes when there are rows already", async () => {
    await setUp();
    expect(constraints).toHaveLength(7);
    expect(await migrateOver(async () => {})).toBe("");
  });

  it("lists the first twenty rows and counts the others", async () => {
    const sam = await addPerson();
    for (let count = 0; count < 23; count++) await addIssue(sam);
    const message = await migrateOver((tx) => tx.$executeRawUnsafe(`UPDATE "Issue" SET "version" = 0`));
    expect(message).toMatch(/Issue_version_check: (EV-\d+, ){19}EV-\d+ and 3 more/);
  });

  it("names every row that is in the way, by its rule", async () => {
    const rows = await setUp();
    const { sam, claude, number, otherNumber, closedNumber, comment } = rows;
    const open = await addIssue(sam);
    const message = await migrateOver(async (tx) => {
      for (const sql of [
        ...setIssue(`"title" = repeat('a', 201)`)(rows),
        block(number, otherNumber),
        block(otherNumber, number),
        putUnder(numberOf(open.key), closedNumber),
        `UPDATE "Comment" SET "authorId" = '${claude.id}'`,
      ]) {
        await tx.$executeRawUnsafe(sql);
      }
    });
    expect(message).toContain("nothing was changed");
    expect(message).toContain(`Issue_title_length_check: ${rows.issue.key}`);
    expect(message).toMatch(
      new RegExp(`Waits for itself: EV-(${number}, EV-${otherNumber}|${otherNumber}, EV-${number})`),
    );
    expect(message).toContain(`Open under a closed parent: ${open.key}`);
    expect(message).toContain(`Not an agent for a person, in Comment: ${comment.id}`);
    expect(message).not.toContain("Hello");
  });
});
