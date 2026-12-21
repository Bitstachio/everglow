/**
 * Prisma writes the values of a query it refuses into the error's message, and
 * errors are logged. This runs a real refused query through what the logger
 * does to it, so a Prisma update that changes the message is noticed here.
 */
import { PrismaClient } from "generated/prisma/client";
import { stdSerializers } from "pino-http";
import { withoutQuery } from "src/common/logging/without-query";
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

    const logged = JSON.stringify(withoutQuery(stdSerializers.err(refused as Error)));

    expect(logged).not.toContain("Jane");
    expect(logged).not.toContain("Doe");
    expect(logged).toContain("update()");
    expect(logged).toContain("Argument `username`");
  });
});
