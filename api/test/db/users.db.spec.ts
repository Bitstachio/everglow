/**
 * The user paths that only a real Postgres can judge: the row lock behind the
 * username change limit, the unique keys behind onboarding and first sign-in
 * provisioning, each raced from separate connection pools standing in for
 * separate API instances. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at an empty database with every migration applied (prisma migrate
 * deploy). It creates and deletes its own users. See docs/rate-limiting.md
 * (the username change limit) and docs/authentication.md (JIT provisioning).
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { PrismaClient } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { UsersService } from "src/users/users.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { USERNAME_CHANGE_LIMIT } from "src/users/users.constants";

const url = process.env.DB_TEST_DATABASE_URL;
// Under the notifications suite's prefix, so that suite still treats a leftover of ours as its own.
const SUB_PREFIX = "dbtest|users|";

if (!url) {
  console.warn(
    "Skipped the database suite: set DB_TEST_DATABASE_URL to an empty, migrated Postgres database to run it " +
      "(docs/rate-limiting.md).",
  );
}
const describeDb = url ? describe : describe.skip;

const newClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url as string }) });
const quietLogger = () => ({
  setContext: jest.fn(),
  info: jest.fn<void, [{ event?: string }?, string?]>(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
});

/** A UsersService on its own pool; only Prisma matters for the paths under test. */
const serviceOn = (client: PrismaClient, logger = quietLogger()) =>
  new UsersService(client as never, {} as never, {} as never, {} as never, {} as never, {} as never, logger as never);

describeDb("users against Postgres", () => {
  const a = newClient();
  const cleanUp = () => a.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });

  beforeAll(() => a.$connect());

  afterAll(async () => {
    await cleanUp();
    await a.$disconnect();
  });

  beforeEach(cleanUp);

  it("records exactly two of five simultaneous username changes", async () => {
    const id = randomUUID();
    const original = `u${id.slice(0, 8)}`;
    await a.user.create({
      data: { id, providerSub: `${SUB_PREFIX}${id}`, details: { create: { username: original, name: "Racer" } } },
    });
    const clients = Array.from({ length: 5 }, newClient);
    const wanted = clients.map((_, i) => `${original}.${i}`);

    try {
      const results = await Promise.allSettled(
        clients.map((client, i) => serviceOn(client).update(id, { username: wanted[i] })),
      );

      const accepted = results.flatMap((result, i) => (result.status === "fulfilled" ? [wanted[i]] : []));
      const rejected = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
      expect(accepted).toHaveLength(USERNAME_CHANGE_LIMIT);
      expect(rejected).toHaveLength(5 - USERNAME_CHANGE_LIMIT);
      for (const reason of rejected) {
        expect(reason).toBeInstanceOf(ApiException);
        expect((reason as ApiException).code).toBe("USERNAME_CHANGE_LIMITED");
      }

      const changes = await a.usernameChange.findMany({ where: { userId: id } });
      expect(changes).toHaveLength(USERNAME_CHANGE_LIMIT);
      expect(changes.map((change) => change.newUsername).sort()).toEqual([...accepted].sort());
      const details = await a.userDetails.findUniqueOrThrow({ where: { userId: id } });
      expect(accepted).toContain(details.username);
    } finally {
      await Promise.all(clients.map((client) => client.$disconnect()));
    }
  });

  it("answers a second onboarding of one account sent at the same time with DETAILS_ALREADY_EXIST", async () => {
    const clients = [newClient(), newClient()];
    const rounds = 20;

    try {
      for (let round = 0; round < rounds; round++) {
        const id = randomUUID();
        await a.user.create({ data: { id, providerSub: `${SUB_PREFIX}${id}` } });
        const dto = { name: "Double Tap", username: `d${id.slice(0, 8)}`, acceptedTerms: true as const };

        const results = await Promise.allSettled(clients.map((client) => serviceOn(client).createDetails(id, dto)));

        // One request onboards the account; the other is told it already is, as a later retry would be.
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const [refusal] = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
        expect(refusal).toBeInstanceOf(ApiException);
        expect((refusal as ApiException).code).toBe("DETAILS_ALREADY_EXIST");
        expect(await a.userDetails.count({ where: { userId: id } })).toBe(1);
      }
    } finally {
      await Promise.all(clients.map((client) => client.$disconnect()));
    }
  });

  it("provisions one user for two first sign-ins of the same subject at once, and both resolve to it", async () => {
    const clients = [newClient(), newClient()];
    const rounds = 15;

    try {
      for (let round = 0; round < rounds; round++) {
        const sub = `${SUB_PREFIX}${randomUUID()}`;
        const loggers = clients.map(() => quietLogger());

        const resolved = await Promise.all(
          clients.map((client, i) => serviceOn(client, loggers[i]).resolveByProviderSub(sub)),
        );

        expect(resolved[0].id).toBe(resolved[1].id);
        expect(resolved[0].providerSub).toBe(sub);
        expect(await a.user.count({ where: { providerSub: sub } })).toBe(1);
        // One sign-in created the account; the other lost the race and found it.
        const provisions = loggers.flatMap((logger) =>
          logger.info.mock.calls.filter(([fields]) => fields?.event === "user.provisioned"),
        );
        expect(provisions).toHaveLength(1);
      }

      // The loser path, forced: a sign-in's insert is still uncommitted when the second one arrives.
      const sub = `${SUB_PREFIX}${randomUUID()}`;
      const id = randomUUID();
      let commit!: () => void;
      const committing = new Promise<void>((resolve) => (commit = resolve));
      let inserted!: () => void;
      const insertedRow = new Promise<void>((resolve) => (inserted = resolve));
      const firstSignIn = clients[0].$transaction(async (tx) => {
        await tx.user.create({ data: { id, providerSub: sub } });
        inserted();
        await committing;
      });
      await Promise.race([insertedRow, firstSignIn]);
      const logger = quietLogger();
      const second = serviceOn(clients[1], logger).resolveByProviderSub(sub);
      await new Promise((resolve) => setTimeout(resolve, 300)); // Its insert is now waiting on the first one's key.

      commit();
      await firstSignIn;

      expect((await second).id).toBe(id);
      expect(logger.info.mock.calls.filter(([fields]) => fields?.event === "user.provisioned")).toHaveLength(0);
      expect(await a.user.count({ where: { providerSub: sub } })).toBe(1);
    } finally {
      await Promise.all(clients.map((client) => client.$disconnect()));
    }
  });

  it("still rejects a pre-deletion JWT after a social-login user re-registers with the same sub", async () => {
    const sub = `${SUB_PREFIX}resignup-${randomUUID()}`;
    const providerSubHash = hashProviderSub(sub);
    const deletedAt = new Date(Date.now() - 10 * 60 * 1000);
    const preDeletionIat = Math.floor(deletedAt.getTime() / 1000) - 60;
    const postResignupIat = Math.floor(Date.now() / 1000) + 5;
    const svc = serviceOn(a);

    try {
      await a.deletedProviderSub.create({
        data: { providerSubHash, formerUserId: randomUUID(), deletedAt },
      });

      // Re-signup with a fresh token succeeds and provisions a new User row.
      const recreated = await svc.resolveByProviderSub(sub, postResignupIat);
      expect(recreated.providerSub).toBe(sub);

      // A stale pre-deletion token must still be rejected on both app and dashboard lookups.
      await expect(svc.resolveByProviderSub(sub, preDeletionIat)).rejects.toMatchObject({ code: "ACCOUNT_DELETED" });
      await expect(svc.findByProviderSub(sub, preDeletionIat)).rejects.toMatchObject({ code: "ACCOUNT_DELETED" });

      // Fresh token continues to work.
      await expect(svc.resolveByProviderSub(sub, postResignupIat)).resolves.toMatchObject({ id: recreated.id });
    } finally {
      await a.deletedProviderSub.deleteMany({ where: { providerSubHash } });
    }
  });

  it("does not overwrite a concurrent username change when saving a stale unchanged username", async () => {
    const id = randomUUID();
    const original = `u${id.slice(0, 8)}`;
    const renamed = `${original}.new`;
    await a.user.create({
      data: { id, providerSub: `${SUB_PREFIX}${id}`, details: { create: { username: original, name: "Before" } } },
    });
    const b = newClient();
    // Intercept after `getOnboardedById` reads `original` so `b` commits the rename before `a` writes.
    let intercepted = false;
    const delayed = a.$extends({
      query: {
        user: {
          async findUnique({ args, query }) {
            const result = await query(args);
            if (!intercepted) {
              intercepted = true;
              await serviceOn(b).update(id, { username: renamed });
            }
            return result;
          },
        },
      },
    }) as unknown as PrismaClient;

    try {
      await serviceOn(delayed).update(id, { username: original, name: "After" });

      const details = await a.userDetails.findUniqueOrThrow({ where: { userId: id } });
      expect(details.name).toBe("After");
      expect(details.username).toBe(renamed);
      expect(await a.usernameChange.count({ where: { userId: id } })).toBe(1);
    } finally {
      await b.$disconnect();
    }
  });
});
