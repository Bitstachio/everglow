/**
 * Prisma writes the values of a query it refuses into the error's message, and
 * errors are logged. This runs a real refused query through what the logger
 * does to it, so a Prisma update that changes the message is noticed here.
 */
import { PrismaClient } from "generated/prisma/client";
import { stdSerializers } from "pino-http";
import { sanitizeError } from "src/common/logging/sanitize-error";
import { isWriteConflict } from "src/prisma/prisma.errors";
import { describeDbSuite, newClient } from "./helpers";

describeDbSuite("prisma errors")("A query Prisma refuses (Postgres)", () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = newClient();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("is logged with what was wrong, and without the values it held", async () => {
    const refused: unknown = await prisma.user
      .update({
        where: { id: "bbbbbbbb-1111-4222-8333-bbbbbbbbbbbb" },
        data: { details: { update: { name: "Jane\n\nDoe", username: 5 as unknown as string } } },
      })
      .catch((error: unknown) => error);
    expect((refused as Error).message).toContain("Doe");

    const logged = JSON.stringify(sanitizeError(stdSerializers.err(refused as Error)));

    expect(logged).not.toContain("Jane");
    expect(logged).not.toContain("Doe");
    expect(logged).toContain("update()");
    expect(logged).toContain("Argument `username`");
  });

  it("is known as a write conflict when Postgres ended a raw query to resolve a deadlock", async () => {
    const lockBoth = (first: number, second: number, bothHaveOne: () => Promise<void>) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(4242, ${first}::int)`;
        await bothHaveOne();
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(4242, ${second}::int)`;
      });
    let having = 0;
    let release: () => void;
    const both = new Promise<void>((resolve) => (release = resolve));
    const bothHaveOne = () => {
      if (++having === 2) release();
      return both;
    };

    const outcomes = await Promise.allSettled([lockBoth(1, 2, bothHaveOne), lockBoth(2, 1, bothHaveOne)]);

    const refused = outcomes.flatMap((outcome) => (outcome.status === "rejected" ? [outcome.reason as unknown] : []));
    expect(refused.map(isWriteConflict)).toEqual([true]);
  });
});
