/**
 * The daily job that deletes old request keys, against a real Postgres.
 * Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { randomUUID } from "crypto";
import {
  REQUEST_KEY_RETENTION_DAYS,
  RequestKeyRetentionService,
} from "src/common/request-keys/request-key-retention.service";
import { REQUEST_KEY_SCOPES } from "src/common/request-keys/request-keys";
import { cleanUp, createEvent, createUser, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|keyretention|";
const DAY_MS = 86_400_000;

describeDbSuite("request key retention")("request key retention against Postgres", () => {
  const prisma = newClient();
  const eventIds: string[] = [];

  afterAll(async () => {
    await cleanUp(prisma, eventIds, SUB_PREFIX);
    await prisma.$disconnect();
  });

  it("deletes keys past the age, of every kind, and leaves newer ones and what the old ones made", async () => {
    const now = new Date();
    const userId = await createUser(prisma, SUB_PREFIX);
    const eventId = await createEvent(prisma, { creatorId: userId });
    eventIds.push(eventId);
    const limit = now.getTime() - REQUEST_KEY_RETENTION_DAYS * DAY_MS;
    const keyFrom = async (createdAt: Date, scope: string) => {
      const key = randomUUID();
      const data = { userId, scope, key, detailsHash: "0".repeat(64), resourceId: eventId, createdAt };
      await prisma.requestKey.create({ data });
      return key;
    };
    const { EVENT_CREATE, UPLOAD_SLOT } = REQUEST_KEY_SCOPES;
    await keyFrom(new Date(limit - 1), EVENT_CREATE);
    await keyFrom(new Date(limit - 1), UPLOAD_SLOT);
    const kept = [await keyFrom(new Date(limit), EVENT_CREATE), await keyFrom(now, UPLOAD_SLOT)];

    const { requestKeys } = await new RequestKeyRetentionService(prisma as never).purgeExpired(now);

    expect(requestKeys).toBeGreaterThanOrEqual(2);
    const left = await prisma.requestKey.findMany({ where: { userId }, select: { key: true } });
    expect(left.map(({ key }) => key).sort()).toEqual(kept.sort());
    expect(await prisma.event.count({ where: { id: eventId } })).toBe(1);
  });
});
