/**
 * Rate limits across two copies of the API, against a real Postgres: however
 * the requests are spread and however many arrive at once, no more than the
 * limit may pass. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 */
import { createHash, randomUUID } from "crypto";
import { RateLimitStorage } from "src/common/rate-limit/rate-limit.storage";
import { describeDbSuite, newClient, quietLogger } from "./helpers";

const LIMIT = 10;
const WINDOW_MS = 60_000;

const newCopy = () => {
  const client = newClient();
  const storage = new RateLimitStorage(client as never, { ...quietLogger(), setContext: jest.fn() } as never);
  return { client, storage };
};

describeDbSuite("rate limits")("rate limits on two copies against Postgres", () => {
  const copies = [newCopy(), newCopy()];
  const keys: string[] = [];

  const newKey = () => {
    const key = createHash("sha256").update(randomUUID()).digest("hex");
    keys.push(key);
    return key;
  };
  const hit = (copy: number, key: string, windowMs = WINDOW_MS, tier = "sensitive") =>
    copies[copy % copies.length].storage.increment(key, windowMs, LIMIT, windowMs, tier);
  const passed = (hits: { isBlocked: boolean }[]) => hits.filter(({ isBlocked }) => !isBlocked).length;

  afterAll(async () => {
    const [{ client }] = copies;
    await client.rateLimitBucket.deleteMany({ where: { key: { in: keys } } });
    await Promise.all(copies.map((copy) => copy.client.$disconnect()));
  });

  it("lets exactly the limit through when requests reach both copies at the same moment", async () => {
    const key = newKey();

    const hits = await Promise.all(Array.from({ length: 60 }, (_, i) => hit(i, key)));

    expect(passed(hits)).toBe(LIMIT);
    for (const { isBlocked, timeToBlockExpire } of hits) {
      if (isBlocked) expect(timeToBlockExpire).toBeGreaterThan(WINDOW_MS / 1000 - 5);
    }
  });

  it("remembers the count when a copy is replaced, as on a deploy", async () => {
    const key = newKey();
    for (let i = 0; i < LIMIT; i++) await hit(0, key);

    const replacement = newCopy();
    await expect(replacement.storage.increment(key, WINDOW_MS, LIMIT, WINDOW_MS, "sensitive")).resolves.toMatchObject({
      isBlocked: true,
    });
    await replacement.client.$disconnect();
  });

  it("does not extend a block by asking again, and starts afresh when it ends", async () => {
    const key = newKey();
    const windowMs = 1_500;
    for (let i = 0; i <= LIMIT; i++) await hit(i, key, windowMs);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await expect(hit(0, key, windowMs)).resolves.toMatchObject({ isBlocked: true, timeToBlockExpire: 1 });

    await new Promise((resolve) => setTimeout(resolve, 700));

    await expect(hit(1, key, windowMs)).resolves.toMatchObject({ isBlocked: false, totalHits: 1 });
  });

  it("deletes counters whose window is over and keeps the others", async () => {
    const over = newKey();
    const current = newKey();
    await hit(0, over, 1);
    await hit(0, current);
    await new Promise((resolve) => setTimeout(resolve, 50));

    // A new copy deletes expired counters on its first hit.
    const copy = newCopy();
    await copy.storage.increment(newKey(), WINDOW_MS, LIMIT, WINDOW_MS, "sensitive");
    await new Promise((resolve) => setTimeout(resolve, 300));

    const left = await copy.client.rateLimitBucket.findMany({ where: { key: { in: [over, current] } } });
    expect(left.map(({ key }) => key)).toEqual([current]);
    await copy.client.$disconnect();
  });
});
