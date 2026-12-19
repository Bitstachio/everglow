/**
 * The account-deletion claim against a real Postgres: the raw SQL every other
 * suite mocks (the timestamp(3) casts, the lease, FOR UPDATE SKIP LOCKED).
 * Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at an empty database with every migration applied (prisma migrate
 * deploy). It creates and deletes its own users, and refuses to start if the
 * database holds any other account, since the reconciler's claim takes the
 * oldest pending deletion in the whole table. Separate connection pools stand
 * in for separate API instances. See docs/account-deletion.md §4.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { AccountDeletionPhotoPolicy, PrismaClient } from "generated/prisma/client";
import {
  ClaimedDeletion,
  claimDeletionForRequest,
  claimNextPendingDeletion,
  leaseUntil,
  releaseDeletionClaim,
} from "src/users/account-deletion-claim";

const url = process.env.DB_TEST_DATABASE_URL;
// Under the notifications suite's prefix, so that suite still treats a leftover of ours as its own.
const SUB_PREFIX = "dbtest|deletion|";
const OTHER_SUITES_PREFIX = "dbtest|";

if (!url) {
  console.warn(
    "Skipped the database suite: set DB_TEST_DATABASE_URL to an empty, migrated Postgres database to run it " +
      "(docs/account-deletion.md §4).",
  );
}
const describeDb = url ? describe : describe.skip;

const newClient = (connectionString = url as string) =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** The same database, with every connection of the pool opened with these Postgres startup options. */
const urlWithOptions = (options: string): string => {
  const withOptions = new URL(url as string);
  withOptions.searchParams.set("options", options);
  return withOptions.toString();
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const after = (date: Date, ms: number) => new Date(date.getTime() + ms);

const BLOCKED = Symbol("blocked");
/** The promise's value, or BLOCKED if it has not settled in `ms`: a hung query fails the test instead of the run. */
const within = <T>(promise: Promise<T>, ms: number): Promise<T | typeof BLOCKED> =>
  Promise.race([promise, new Promise<typeof BLOCKED>((resolve) => setTimeout(() => resolve(BLOCKED), ms))]);

describeDb("account deletion claims against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const c = newClient();
  const now = () => new Date(Math.floor(Date.now() / SECOND) * SECOND);

  const cleanUp = () => a.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });

  const createUser = async (
    data: {
      deletionStartedAt?: Date;
      deletionAttempts?: number;
      deletionClaimedUntil?: Date;
    } = {},
  ) => {
    const id = randomUUID();
    await a.user.create({ data: { id, providerSub: `${SUB_PREFIX}${id}`, ...data } });
    return id;
  };

  const row = (id: string) =>
    a.user.findUniqueOrThrow({
      where: { id },
      select: {
        deletionStartedAt: true,
        deletionPhotoPolicy: true,
        deletionClaimedUntil: true,
        deletionAttempts: true,
      },
    });

  /** The reconciler's claim at `at`, over deletions at least `minAgeMs` old (the production gate is ten minutes). */
  const reconcile = (client: PrismaClient, at: Date, skipIds: string[] = [], minAgeMs = 10 * MINUTE) =>
    claimNextPendingDeletion(client, { startedBefore: after(at, -minAgeMs), maxAttempts: 5, skipIds }, at);

  beforeAll(async () => {
    await Promise.all([a.$connect(), b.$connect(), c.$connect()]);
    const others = await a.user.count({ where: { NOT: { providerSub: { startsWith: OTHER_SUITES_PREFIX } } } });
    if (others > 0) {
      throw new Error(
        `DB_TEST_DATABASE_URL holds ${others} other account(s). Point it at an empty, migrated database: ` +
          "the reconciler's claim takes the oldest pending deletion in the whole table.",
      );
    }
  });

  afterAll(async () => {
    await cleanUp();
    await Promise.all([a.$disconnect(), b.$disconnect(), c.$disconnect()]);
  });

  beforeEach(cleanUp);

  it("stamps the start time and photo choice once, and keeps both when the deletion is claimed again", async () => {
    const id = await createUser();
    const first = now();

    const claim = await claimDeletionForRequest(a, id, AccountDeletionPhotoPolicy.KEEP, first);

    expect(claim).toMatchObject({
      id,
      deletionStartedAt: first,
      deletionPhotoPolicy: AccountDeletionPhotoPolicy.KEEP,
      deletionClaimedUntil: leaseUntil(first),
      deletionAttempts: 0,
      auth0DeletedAt: null,
    });
    expect(await row(id)).toMatchObject({
      deletionStartedAt: first,
      deletionPhotoPolicy: AccountDeletionPhotoPolicy.KEEP,
      deletionClaimedUntil: leaseUntil(first),
    });

    // The first pass fails and gives the claim up; the person taps again later, choosing the other option.
    await releaseDeletionClaim(a, claim as ClaimedDeletion);
    expect((await row(id)).deletionClaimedUntil).toBeNull();
    const later = after(first, 20 * MINUTE);

    const again = await claimDeletionForRequest(b, id, AccountDeletionPhotoPolicy.DELETE, later);

    expect(again).toMatchObject({
      id,
      deletionStartedAt: first,
      deletionPhotoPolicy: AccountDeletionPhotoPolicy.KEEP,
      deletionClaimedUntil: leaseUntil(later),
    });
    expect(await row(id)).toMatchObject({
      deletionStartedAt: first,
      deletionPhotoPolicy: AccountDeletionPhotoPolicy.KEEP,
      deletionClaimedUntil: leaseUntil(later),
    });
  });

  it("refuses a claim while another pass's lease is live, and grants it once the lease has expired", async () => {
    const id = await createUser();
    const t0 = now();
    const held = (await claimDeletionForRequest(a, id, AccountDeletionPhotoPolicy.DELETE, t0)) as ClaimedDeletion;

    // Neither a second request nor the reconciler, on another instance, gets in while the lease runs.
    expect(await claimDeletionForRequest(b, id, AccountDeletionPhotoPolicy.DELETE, after(t0, SECOND))).toBeNull();
    expect(await reconcile(b, after(held.deletionClaimedUntil, -1), [], 0)).toBeNull();
    expect(
      await claimDeletionForRequest(b, id, AccountDeletionPhotoPolicy.DELETE, after(held.deletionClaimedUntil, -1)),
    ).toBeNull();
    expect((await row(id)).deletionClaimedUntil).toEqual(held.deletionClaimedUntil);

    // One millisecond past the lease, the row is free again, to either kind of pass.
    const expired = after(held.deletionClaimedUntil, 1);
    const taken = await claimDeletionForRequest(b, id, AccountDeletionPhotoPolicy.DELETE, expired);

    expect(taken).toMatchObject({ id, deletionClaimedUntil: leaseUntil(expired) });
    expect((await row(id)).deletionClaimedUntil).toEqual(leaseUntil(expired));

    const reconcileAt = after(leaseUntil(expired), 1);
    expect(await reconcile(a, after(leaseUntil(expired), -1), [], 0)).toBeNull();
    expect(await reconcile(a, reconcileAt, [], 0)).toMatchObject({ id, deletionClaimedUntil: leaseUntil(reconcileAt) });
  });

  it("returns null for a user row that is gone", async () => {
    const neverExisted = randomUUID();
    const deleted = await createUser();
    await a.user.delete({ where: { id: deleted } });

    expect(await claimDeletionForRequest(a, neverExisted, AccountDeletionPhotoPolicy.KEEP)).toBeNull();
    expect(await claimDeletionForRequest(a, deleted, AccountDeletionPhotoPolicy.DELETE)).toBeNull();
    expect(await reconcile(a, now())).toBeNull();
  });

  it("gives two reconciler instances that ask at once different rows", async () => {
    const t = now();
    const started = (i: number) => after(t, -(10 - i) * HOUR);

    // Asked at the same moment, over and over: two rows, two instances, never the same row.
    for (let round = 0; round < 25; round++) {
      await cleanUp();
      const ids = [
        await createUser({ deletionStartedAt: started(0) }),
        await createUser({ deletionStartedAt: started(1) }),
      ];

      const [fromA, fromB] = await Promise.all([reconcile(a, t), reconcile(b, t)]);

      expect(fromA).not.toBeNull();
      expect(fromB).not.toBeNull();
      expect([fromA!.id, fromB!.id].sort()).toEqual([...ids].sort());
    }

    // And with the overlap forced: a transaction holds the oldest row's lock while the others ask.
    await cleanUp();
    const [oldest, middle, newest] = [
      await createUser({ deletionStartedAt: started(0) }),
      await createUser({ deletionStartedAt: started(1) }),
      await createUser({ deletionStartedAt: started(2) }),
    ];
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockedOldest = new Promise<void>((resolve) => (locked = resolve));
    const holder = c.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${oldest}::uuid FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 30 * SECOND },
    );
    const pending: Promise<unknown>[] = [holder];

    try {
      await Promise.race([lockedOldest, holder]);
      const askA = reconcile(a, t);
      const askB = reconcile(b, t);
      pending.push(askA, askB);

      const [gotA, gotB] = await Promise.all([within(askA, 3 * SECOND), within(askB, 3 * SECOND)]);

      // Neither waits for the locked row, and neither takes it; each takes one of the others.
      expect(gotA).not.toBe(BLOCKED);
      expect(gotB).not.toBe(BLOCKED);
      expect([(gotA as ClaimedDeletion).id, (gotB as ClaimedDeletion).id].sort()).toEqual([middle, newest].sort());
    } finally {
      release();
      await Promise.allSettled(pending);
    }

    // The locked row was skipped, not lost: it is the next one claimed.
    expect(await reconcile(a, t)).toMatchObject({ id: oldest });
  });

  it("claims the oldest eligible deletion, skipping fresh, exhausted, leased and already-tried rows", async () => {
    const t = now();
    const ago = (ms: number) => after(t, -ms);
    const live = after(t, 3 * MINUTE);
    const tried = await createUser({ deletionStartedAt: ago(6 * HOUR) });
    const leased = await createUser({ deletionStartedAt: ago(5 * HOUR), deletionClaimedUntil: live });
    const exhausted = await createUser({ deletionStartedAt: ago(4 * HOUR), deletionAttempts: 5 });
    const expiredLease = await createUser({
      deletionStartedAt: ago(3 * HOUR + 30 * MINUTE),
      deletionClaimedUntil: after(t, -1),
    });
    const eligible = await createUser({ deletionStartedAt: ago(3 * HOUR), deletionAttempts: 4 });
    const newer = await createUser({ deletionStartedAt: ago(2 * HOUR) });
    const fresh = await createUser({ deletionStartedAt: ago(MINUTE) });
    const notDeleting = await createUser();

    const claimed: string[] = [];
    for (let next = await reconcile(a, t, [tried]); next; next = await reconcile(b, t, [tried])) {
      claimed.push(next.id);
      expect(next.deletionClaimedUntil).toEqual(leaseUntil(t));
      expect(claimed.length).toBeLessThan(10);
    }

    // Oldest first; a row claimed in this run is held, so it is not handed out twice.
    expect(claimed).toEqual([expiredLease, eligible, newer]);
    // Nothing else was touched.
    expect((await row(leased)).deletionClaimedUntil).toEqual(live);
    for (const id of [tried, exhausted, fresh, notDeleting]) {
      expect((await row(id)).deletionClaimedUntil).toBeNull();
    }
    expect((await row(exhausted)).deletionAttempts).toBe(5);
  });

  it("releases only its own lease, leaving one another pass took over", async () => {
    const id = await createUser();
    const t0 = now();
    const first = (await claimDeletionForRequest(a, id, AccountDeletionPhotoPolicy.KEEP, t0)) as ClaimedDeletion;
    // The first pass stalls past its lease; another instance takes the row over.
    const second = (await claimDeletionForRequest(
      b,
      id,
      AccountDeletionPhotoPolicy.KEEP,
      after(first.deletionClaimedUntil, SECOND),
    )) as ClaimedDeletion;
    expect(second.deletionClaimedUntil).not.toEqual(first.deletionClaimedUntil);

    // The stalled pass wakes up, fails and releases: that must not free the other pass's row.
    await releaseDeletionClaim(a, first);

    expect((await row(id)).deletionClaimedUntil).toEqual(second.deletionClaimedUntil);
    expect(
      await claimDeletionForRequest(a, id, AccountDeletionPhotoPolicy.KEEP, after(second.deletionClaimedUntil, -1)),
    ).toBeNull();

    // The pass that holds the lease can release it, and the row is free at once.
    await releaseDeletionClaim(b, second);

    expect((await row(id)).deletionClaimedUntil).toBeNull();
    expect(await claimDeletionForRequest(a, id, AccountDeletionPhotoPolicy.KEEP, after(t0, 2 * SECOND))).not.toBeNull();
  });

  it("compares leases the same way under a non-UTC session time zone", async () => {
    const toronto = newClient(urlWithOptions("-c TimeZone=America/Toronto"));
    const tokyo = newClient(urlWithOptions("-c TimeZone=Asia/Tokyo"));
    try {
      // The session zones really are applied, and differ from each other.
      const zone = async (client: PrismaClient) =>
        (await client.$queryRaw<{ TimeZone: string }[]>`SHOW TIME ZONE`)[0].TimeZone;
      expect(await zone(toronto)).toBe("America/Toronto");
      expect(await zone(tokyo)).toBe("Asia/Tokyo");

      const id = await createUser();
      const t0 = now();

      const held = (await claimDeletionForRequest(toronto, id, AccountDeletionPhotoPolicy.KEEP, t0)) as ClaimedDeletion;

      // The lease is stored as UTC wall time, whatever zone the session that wrote it was in.
      expect(held.deletionClaimedUntil).toEqual(leaseUntil(t0));
      const [stored] = await a.$queryRaw<{ started: string; until: string }[]>`
        SELECT "deletionStartedAt"::text AS started, "deletionClaimedUntil"::text AS until FROM "User" WHERE "id" = ${id}::uuid`;
      expect(stored.started).toBe(
        t0
          .toISOString()
          .replace("T", " ")
          .replace(/\.\d+Z$/, ""),
      );
      expect(stored.until).toBe(
        leaseUntil(t0)
          .toISOString()
          .replace("T", " ")
          .replace(/\.\d+Z$/, ""),
      );

      // Every comparison lands on the same millisecond from sessions in other zones.
      expect(
        await claimDeletionForRequest(tokyo, id, AccountDeletionPhotoPolicy.KEEP, after(held.deletionClaimedUntil, -1)),
      ).toBeNull();
      expect(await reconcile(tokyo, after(held.deletionClaimedUntil, -1), [], 0)).toBeNull();
      expect(await claimDeletionForRequest(a, id, AccountDeletionPhotoPolicy.KEEP, after(t0, SECOND))).toBeNull();

      // Released by a session in another zone, matched on the lease value exactly.
      await releaseDeletionClaim(tokyo, held);
      expect((await row(id)).deletionClaimedUntil).toBeNull();

      const retaken = (await claimDeletionForRequest(
        tokyo,
        id,
        AccountDeletionPhotoPolicy.KEEP,
        after(t0, MINUTE),
      )) as ClaimedDeletion;
      expect(retaken.deletionClaimedUntil).toEqual(leaseUntil(after(t0, MINUTE)));
      expect(
        await claimDeletionForRequest(
          toronto,
          id,
          AccountDeletionPhotoPolicy.KEEP,
          after(retaken.deletionClaimedUntil, 1),
        ),
      ).toMatchObject({ id });
      // The reconciler path, past the lease and over the age gate, from a session in a third zone.
      const nowTokyo = after(retaken.deletionClaimedUntil, 2 * HOUR);
      expect(await reconcile(tokyo, nowTokyo)).toMatchObject({ id, deletionClaimedUntil: leaseUntil(nowTokyo) });
    } finally {
      await Promise.all([toronto.$disconnect(), tokyo.$disconnect()]);
    }
  });
});
