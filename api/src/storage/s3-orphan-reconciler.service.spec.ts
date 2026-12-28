import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { ListObjectsResult, S3ObjectSummary, S3Service } from "src/sdk/aws/s3/s3.service";
import { OrphanSourceRegistry } from "./orphan-source.registry";
import { S3OrphanReconcilerService, S3OrphanReconcileResult } from "./s3-orphan-reconciler.service";

describe("S3OrphanReconcilerService", () => {
  let service: S3OrphanReconcilerService;
  let registry: OrphanSourceRegistry;
  let source: {
    prefix: string;
    kind: string;
    minObjectAgeMs?: number;
    isOwnedKey: jest.Mock;
    findReferencedKeys: jest.Mock;
  };
  let s3Service: { listObjects: jest.Mock; deleteObject: jest.Mock };
  let logger: { setContext: jest.Mock; info: jest.Mock; error: jest.Mock };
  let batchSize: number;
  let minAgeHours: number;
  let maxSharePercent: number;
  /** Objects under another prefix that a row references, so that a few orphans are no reason to stop. */
  let good: number;

  const HOUR_MS = 60 * 60 * 1000;
  const MIN_AGE_HOURS = 24;
  const PREFIX = "things/";
  const GOOD_PREFIX = "good/";

  const referencedKey = `${PREFIX}referenced`;
  const orphanKey = `${PREFIX}orphan`;
  const otherOrphanKey = `${PREFIX}other-orphan`;
  const thirdOrphanKey = `${PREFIX}third-orphan`;
  const foreignKey = `${PREFIX}README.txt`;

  const object = (key: string, ageHours = MIN_AGE_HOURS + 1, sizeBytes = 1024): S3ObjectSummary => ({
    key,
    sizeBytes,
    lastModified: new Date(Date.now() - ageHours * HOUR_MS),
  });

  const page = (objects: S3ObjectSummary[], nextContinuationToken?: string): ListObjectsResult => ({
    objects,
    nextContinuationToken,
  });

  const objects = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => object(`${prefix}${index}`));

  /** The result of a run, with the good objects counted in. */
  const summary = (counts: Partial<S3OrphanReconcileResult> & { scanned: number }): S3OrphanReconcileResult => ({
    skipped: 0,
    deleted: 0,
    failed: 0,
    orphaned: (counts.deleted ?? 0) + (counts.failed ?? 0),
    stopped: false,
    completed: true,
    ...counts,
    scanned: counts.scanned + good,
  });

  const buildSource = (prefix: string): typeof source => ({
    prefix,
    kind: "files",
    isOwnedKey: jest.fn((key: string) => key.startsWith(prefix) && !key.endsWith(".txt")),
    findReferencedKeys: jest.fn().mockResolvedValue([]),
  });

  beforeEach(async () => {
    batchSize = 100;
    minAgeHours = MIN_AGE_HOURS;
    maxSharePercent = 1;
    good = 10;
    s3Service = {
      listObjects: jest.fn().mockResolvedValue(page([])),
      deleteObject: jest.fn().mockResolvedValue(undefined),
    };
    logger = { setContext: jest.fn(), info: jest.fn(), error: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        S3OrphanReconcilerService,
        OrphanSourceRegistry,
        {
          provide: S3Service,
          useValue: {
            deleteObject: s3Service.deleteObject,
            listObjects: (prefix: string, token?: string) =>
              prefix === GOOD_PREFIX
                ? Promise.resolve(page(objects(GOOD_PREFIX, good)))
                : (s3Service.listObjects(prefix, token) as Promise<ListObjectsResult>),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              if (key === "storage.orphanReconcilerBatchSize") return batchSize;
              if (key === "storage.orphanReconcilerMinObjectAgeHours") return minAgeHours;
              if (key === "storage.orphanReconcilerMaxSharePercent") return maxSharePercent;
              throw new Error(`Unexpected config key: ${key}`);
            }),
          },
        },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(S3OrphanReconcilerService);
    registry = module.get(OrphanSourceRegistry);
    source = buildSource(PREFIX);
    registry.register(source);
    registry.register({
      prefix: GOOD_PREFIX,
      kind: "files",
      isOwnedKey: () => true,
      findReferencedKeys: (keys) => Promise.resolve(keys),
    });
  });

  it("deletes objects the source does not reference and keeps the referenced ones", async () => {
    s3Service.listObjects.mockResolvedValue(page([object(referencedKey), object(orphanKey)]));
    source.findReferencedKeys.mockResolvedValue([referencedKey]);

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 2, skipped: 0, deleted: 1, failed: 0, completed: true }));
    expect(s3Service.listObjects).toHaveBeenCalledWith(PREFIX, undefined);
    expect(source.findReferencedKeys).toHaveBeenCalledWith([referencedKey, orphanKey]);
    expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
    expect(s3Service.deleteObject).toHaveBeenCalledWith(orphanKey);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "storage.orphan_reconcile.deleted",
        prefix: PREFIX,
        key: orphanKey,
        sizeBytes: 1024,
        audit: true,
      }),
      expect.any(String),
    );
  });

  it("never looks up or deletes keys the source does not recognise", async () => {
    s3Service.listObjects.mockResolvedValue(page([object(foreignKey), object(orphanKey)]));

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 2, skipped: 1, deleted: 1, failed: 0, completed: true }));
    expect(source.findReferencedKeys).toHaveBeenCalledWith([orphanKey]);
    expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
    expect(s3Service.deleteObject).toHaveBeenCalledWith(orphanKey);
  });

  it("skips objects newer than the minimum age and objects without a timestamp", async () => {
    s3Service.listObjects.mockResolvedValue(
      page([object(orphanKey, 1), { key: otherOrphanKey, sizeBytes: 1 }, object(thirdOrphanKey, MIN_AGE_HOURS + 1)]),
    );

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 3, skipped: 2, deleted: 1, failed: 0, completed: true }));
    expect(source.findReferencedKeys).toHaveBeenCalledWith([thirdOrphanKey]);
    expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
    expect(s3Service.deleteObject).toHaveBeenCalledWith(thirdOrphanKey);
  });

  it("does not query the database for a page with no candidates", async () => {
    s3Service.listObjects.mockResolvedValue(page([object(orphanKey, 1)]));

    await service.reconcileOrphanedObjects();

    expect(source.findReferencedKeys).not.toHaveBeenCalled();
  });

  it("continues after a failed delete and counts it", async () => {
    s3Service.listObjects.mockResolvedValue(page([object(orphanKey), object(otherOrphanKey)]));
    s3Service.deleteObject.mockRejectedValueOnce(new Error("s3 down"));

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 2, skipped: 0, deleted: 1, failed: 1, completed: true }));
    expect(s3Service.deleteObject).toHaveBeenCalledTimes(2);
    expect(s3Service.deleteObject).toHaveBeenLastCalledWith(otherOrphanKey);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "storage.orphan_reconcile.delete_failed", key: orphanKey }),
      expect.any(String),
    );
  });

  it("walks every page of the listing", async () => {
    s3Service.listObjects
      .mockResolvedValueOnce(page([object(orphanKey)], "token-2"))
      .mockResolvedValueOnce(page([object(otherOrphanKey)]));

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 2, skipped: 0, deleted: 2, failed: 0, completed: true }));
    expect(s3Service.listObjects).toHaveBeenCalledTimes(2);
    expect(s3Service.listObjects).toHaveBeenNthCalledWith(1, PREFIX, undefined);
    expect(s3Service.listObjects).toHaveBeenNthCalledWith(2, PREFIX, "token-2");
    expect(source.findReferencedKeys).toHaveBeenCalledTimes(2);
  });

  it("deletes no more than the batch cap, and says how many are left", async () => {
    batchSize = 2;
    s3Service.listObjects
      .mockResolvedValueOnce(page([object(orphanKey)], "token-2"))
      .mockResolvedValueOnce(page([object(otherOrphanKey), object(thirdOrphanKey)]));

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 3, orphaned: 3, deleted: 2, completed: false }));
    expect(s3Service.deleteObject).toHaveBeenCalledTimes(2);
    expect(s3Service.deleteObject).not.toHaveBeenCalledWith(thirdOrphanKey);
  });

  it("counts failed deletes against the batch cap", async () => {
    batchSize = 1;
    s3Service.listObjects.mockResolvedValue(page([object(orphanKey), object(otherOrphanKey)]));
    s3Service.deleteObject.mockRejectedValueOnce(new Error("s3 down"));

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 2, orphaned: 2, failed: 1, completed: false }));
    expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
  });

  it("completes a run that deletes exactly the batch cap with nothing left over", async () => {
    batchSize = 1;
    s3Service.listObjects.mockResolvedValue(page([object(orphanKey)]));

    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 1, skipped: 0, deleted: 1, failed: 0, completed: true }));
  });

  it("returns zero counts for an empty bucket and still logs the summary", async () => {
    good = 0;
    const result = await service.reconcileOrphanedObjects();

    expect(result).toEqual(summary({ scanned: 0 }));
    expect(source.findReferencedKeys).not.toHaveBeenCalled();
    expect(s3Service.deleteObject).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "storage.orphan_reconcile.completed",
        scanned: 0,
        deleted: 0,
        failed: 0,
        completed: true,
        minObjectAgeHours: MIN_AGE_HOURS,
        audit: true,
      }),
      expect.any(String),
    );
  });

  describe("with several sources", () => {
    const OTHER_PREFIX = "others/";
    const otherSourceOrphanKey = `${OTHER_PREFIX}orphan`;
    let otherSource: typeof source;

    beforeEach(() => {
      otherSource = buildSource(OTHER_PREFIX);
      registry.register(otherSource);
      s3Service.listObjects.mockImplementation((prefix: string) =>
        Promise.resolve(page(prefix === PREFIX ? [object(orphanKey)] : [object(otherSourceOrphanKey)])),
      );
    });

    it("walks every registered prefix and asks each source only about its own keys", async () => {
      const result = await service.reconcileOrphanedObjects();

      expect(result).toEqual(summary({ scanned: 2, skipped: 0, deleted: 2, failed: 0, completed: true }));
      expect(s3Service.listObjects).toHaveBeenCalledWith(PREFIX, undefined);
      expect(s3Service.listObjects).toHaveBeenCalledWith(OTHER_PREFIX, undefined);
      expect(source.findReferencedKeys).toHaveBeenCalledWith([orphanKey]);
      expect(otherSource.findReferencedKeys).toHaveBeenCalledWith([otherSourceOrphanKey]);
    });

    it("shares one batch cap across the sources", async () => {
      batchSize = 1;

      const result = await service.reconcileOrphanedObjects();

      expect(result).toEqual(summary({ scanned: 2, orphaned: 2, deleted: 1, completed: false }));
      expect(s3Service.deleteObject).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObject).toHaveBeenCalledWith(orphanKey);
    });
  });

  describe("when many objects look orphaned", () => {
    /** The bucket holds `known` objects with a row and `unknown` ones without. */
    const run = async (known: number, unknown: number) => {
      good = known;
      s3Service.listObjects.mockResolvedValue(page(objects(PREFIX, unknown)));
      return service.reconcileOrphanedObjects();
    };

    it.each([
      { situation: "an empty database", known: 0, unknown: 5000 },
      { situation: "an empty database and a single file", known: 0, unknown: 1 },
      { situation: "an empty database and a small bucket", known: 0, unknown: 13 },
      { situation: "an older copy and a small bucket", known: 6, unknown: 7 },
      { situation: "a copy a week old, of a month of uploads", known: 23_000, unknown: 7000 },
      { situation: "a copy a day old, of a month of uploads", known: 29_000, unknown: 1000 },
      { situation: "one more than a small bucket may lose", known: 500, unknown: 21 },
    ])("deletes nothing and alerts: $situation", async ({ known, unknown }) => {
      const result = await run(known, unknown);

      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(result).toEqual(summary({ scanned: unknown, orphaned: unknown, stopped: true, completed: false }));
      expect(logger.error.mock.calls).toEqual([
        [
          expect.objectContaining({
            event: "storage.orphan_reconcile.stopped",
            kind: "files",
            orphaned: unknown,
            scanned: known + unknown,
          }),
          expect.any(String),
        ],
      ]);
    });

    it.each([
      { situation: "a normal day", known: 5000, unknown: 6 },
      { situation: "a normal day in a small bucket", known: 10, unknown: 3 },
      { situation: "uploads that landed after their account was deleted", known: 800, unknown: 20 },
      { situation: "the same share in a large bucket", known: 9920, unknown: 80 },
    ])("deletes them without an alert: $situation", async ({ known, unknown }) => {
      const result = await run(known, unknown);

      expect(s3Service.deleteObject).toHaveBeenCalledTimes(unknown);
      expect(result).toEqual(summary({ scanned: unknown, deleted: unknown }));
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("counts every page and prefix before the first delete", async () => {
      good = 100;
      s3Service.listObjects
        .mockResolvedValueOnce(page(objects(`${PREFIX}a`, 20), "token-2"))
        .mockResolvedValueOnce(page(objects(`${PREFIX}b`, 20)));

      await expect(service.reconcileOrphanedObjects()).resolves.toMatchObject({ orphaned: 40, stopped: true });
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
    });

    it("measures against the objects it looked up, not those it skipped", async () => {
      good = 0;
      s3Service.listObjects.mockResolvedValue(
        page([object(orphanKey), ...Array.from({ length: 50 }, (_, index) => object(`${PREFIX}new-${index}`, 1))]),
      );

      await expect(service.reconcileOrphanedObjects()).resolves.toMatchObject({ skipped: 50, stopped: true });
    });

    it("clears what a large event left behind when S3 refused its deletes, once the share is 100", async () => {
      await expect(run(3000, 3000)).resolves.toMatchObject({ deleted: 0, stopped: true });
      maxSharePercent = 99;
      await expect(run(3000, 3000)).resolves.toMatchObject({ deleted: 0, stopped: true });

      maxSharePercent = 100;
      await expect(run(3000, 3000)).resolves.toMatchObject({ deleted: 100, stopped: false, completed: false });
      await expect(run(3000, 60)).resolves.toMatchObject({ deleted: 60, stopped: false, completed: true });
    });

    it("allows a larger share when it is raised", async () => {
      maxSharePercent = 30;

      await expect(run(3000, 900)).resolves.toMatchObject({ deleted: 100, stopped: false });
    });

    describe("of one kind", () => {
      /** 30,000 good photos, and `known` and `unknown` files of another kind. */
      const runWith = async (kind: string, known: number, unknown: number) => {
        good = 30_000;
        source.kind = kind;
        s3Service.listObjects.mockResolvedValue(page(objects(PREFIX, known + unknown)));
        source.findReferencedKeys.mockImplementation((keys: string[]) => Promise.resolve(keys.slice(0, known)));
        return service.reconcileOrphanedObjects();
      };

      it.each([
        { situation: "all evidence rows are missing", kind: "evidence", known: 0, unknown: 60 },
        { situation: "a few rows are all there were", kind: "evidence", known: 0, unknown: 6 },
        { situation: "half of the avatars have none", kind: "avatars", known: 10, unknown: 10 },
        { situation: "more than a few covers have none", kind: "covers", known: 500, unknown: 21 },
      ])("deletes nothing at all and names it: $situation", async ({ kind, known, unknown }) => {
        const result = await runWith(kind, known, unknown);

        expect(result).toMatchObject({ deleted: 0, orphaned: unknown, stopped: true });
        expect(s3Service.deleteObject).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            event: "storage.orphan_reconcile.stopped",
            kind,
            kinds: { files: { checked: 30_000, orphaned: 0 }, [kind]: { checked: known + unknown, orphaned: unknown } },
          }),
          expect.any(String),
        );
      });

      it.each([
        { situation: "one of a handful of avatars", known: 4, unknown: 1 },
        { situation: "the only avatar", known: 0, unknown: 1 },
        { situation: "a few of a few", known: 5, unknown: 5 },
        { situation: "less than half", known: 21, unknown: 20 },
      ])("still deletes $situation", async ({ known, unknown }) => {
        await expect(runWith("avatars", known, unknown)).resolves.toMatchObject({ deleted: unknown, stopped: false });
      });
    });
  });

  describe("source minimum age", () => {
    const SOURCE_MIN_AGE_HOURS = 2;

    beforeEach(() => {
      source.minObjectAgeMs = SOURCE_MIN_AGE_HOURS * HOUR_MS;
    });

    it("keeps young objects even when the configured age buffer is disabled", async () => {
      minAgeHours = 0;
      s3Service.listObjects.mockResolvedValue(page([object(orphanKey, 1), object(otherOrphanKey, 3)]));

      const result = await service.reconcileOrphanedObjects();

      expect(result).toEqual(summary({ scanned: 2, skipped: 1, deleted: 1, failed: 0, completed: true }));
      expect(s3Service.deleteObject).toHaveBeenCalledWith(otherOrphanKey);
    });

    it("does not lower a larger configured age", async () => {
      s3Service.listObjects.mockResolvedValue(page([object(orphanKey, 3)]));

      const result = await service.reconcileOrphanedObjects();

      expect(result).toEqual(summary({ scanned: 1, skipped: 1, deleted: 0, failed: 0, completed: true }));
    });
  });

  it("does nothing when no source is registered", async () => {
    const module = await Test.createTestingModule({
      providers: [
        S3OrphanReconcilerService,
        OrphanSourceRegistry,
        { provide: S3Service, useValue: s3Service },
        { provide: ConfigService, useValue: { getOrThrow: jest.fn().mockReturnValue(1) } },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    const result = await module.get(S3OrphanReconcilerService).reconcileOrphanedObjects();

    good = 0;
    expect(result).toEqual(summary({ scanned: 0 }));
    expect(s3Service.listObjects).not.toHaveBeenCalled();
  });

  it("propagates a listing failure so the scheduler can report the run", async () => {
    s3Service.listObjects.mockRejectedValue(new Error("list failed"));

    await expect(service.reconcileOrphanedObjects()).rejects.toThrow("list failed");

    expect(s3Service.deleteObject).not.toHaveBeenCalled();
  });

  it("propagates a failed reference lookup so the scheduler reports the run, deleting nothing", async () => {
    s3Service.listObjects.mockResolvedValue(page([object(orphanKey)]));
    source.findReferencedKeys.mockRejectedValue(new Error("db down"));

    await expect(service.reconcileOrphanedObjects()).rejects.toThrow("db down");

    expect(s3Service.deleteObject).not.toHaveBeenCalled();
  });

  it("treats an object exactly at the age cutoff as a candidate", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-23T12:00:00.000Z"));
    try {
      s3Service.listObjects.mockResolvedValue(page([object(orphanKey, MIN_AGE_HOURS)]));

      const result = await service.reconcileOrphanedObjects();

      expect(result).toEqual(summary({ scanned: 1, skipped: 0, deleted: 1, failed: 0, completed: true }));
      expect(s3Service.deleteObject).toHaveBeenCalledWith(orphanKey);
    } finally {
      jest.useRealTimers();
    }
  });
});
