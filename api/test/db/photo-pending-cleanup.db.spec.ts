/**
 * The hourly cleanup of unconfirmed uploads against a real Postgres, run after
 * run: what it keeps, what it releases, and how often it asks S3, which is a
 * stub. Runs in CI; opt-in locally like the other suites here.
 *
 * The job looks at every PENDING photo in the database, so assertions only
 * look at this suite's rows.
 */
import { AccessLevel, PhotoStatus } from "generated/prisma/client";
import { PhotoPendingCleanupService } from "src/photos/photo-pending-cleanup.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|pending-cleanup|";
const HOUR_MS = 60 * 60 * 1000;
const BATCH_SIZE = 2;

const describeDb = describeDbSuite("pending cleanup");

describeDb("pending cleanup against Postgres", () => {
  const client = newClient();
  let eventId: string;
  let uploaderId: string;
  /** Ids of the photos whose upload is in S3. */
  let landed: Set<string>;
  let asked: string[];
  let service: PhotoPendingCleanupService;

  /** A slot reserved `hours` ago and never confirmed. */
  const slot = async (hours: number, upload: "landed" | "empty") => {
    const id = await createPhoto(client, eventId, uploaderId, {
      status: PhotoStatus.PENDING,
      createdAt: new Date(Date.now() - hours * HOUR_MS),
    });
    if (upload === "landed") landed.add(id);
    return id;
  };
  const idOf = (s3Key: string) => s3Key.split("/").at(-1) as string;
  const left = async () => (await client.photo.findMany({ where: { eventId } })).map((photo) => photo.id).sort();

  beforeEach(async () => {
    eventId = await createEvent(client);
    uploaderId = await createUser(client, SUB_PREFIX);
    await addMember(client, eventId, uploaderId, AccessLevel.PARTICIPANT);
    landed = new Set();
    asked = [];
    const s3 = {
      headObject: (key: string) => {
        asked.push(idOf(key));
        return Promise.resolve({ exists: landed.has(idOf(key)) });
      },
      deleteObjects: (keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }),
    };
    const settings: Record<string, number> = {
      "photos.pendingCleanupMaxAgeHours": 24,
      "photos.pendingCleanupBatchSize": BATCH_SIZE,
    };
    service = new PhotoPendingCleanupService(
      client as never,
      s3 as never,
      { getOrThrow: (key: string) => settings[key] } as never,
      quietLogger() as never,
    );
  });

  afterEach(() => cleanUp(client, [eventId], SUB_PREFIX));
  afterAll(() => client.$disconnect());

  it("asks S3 once about an upload that landed, and keeps it for the uploader to confirm", async () => {
    const kept = await slot(3, "landed");

    for (let run = 0; run < 3; run++) await service.cleanupStalePendingPhotos();

    expect(asked).toEqual([kept]);
    expect(await client.photo.findUniqueOrThrow({ where: { id: kept } })).toMatchObject({
      status: PhotoStatus.PENDING,
    });
  });

  it("releases an empty slot even when a batch of kept uploads is ahead of it", async () => {
    const kept = await Promise.all(Array.from({ length: BATCH_SIZE }, (_, i) => slot(5 + i, "landed")));
    const empty = await slot(3, "empty");

    await service.cleanupStalePendingPhotos();
    expect(await left()).toContain(empty); // The batch was full.
    await service.cleanupStalePendingPhotos();

    expect(await left()).toEqual([...kept].sort());
  });

  it("leaves a slot alone while its upload can still land, and asks only after that", async () => {
    const uploading = await slot(1.2, "empty");

    await service.cleanupStalePendingPhotos();

    expect(asked).toEqual([]);
    expect(await left()).toEqual([uploading]);
  });

  it("still removes a kept upload nobody confirmed in a day, and never one that was confirmed", async () => {
    const confirmed = await slot(23, "landed");
    const abandoned = await slot(23, "landed");
    await service.cleanupStalePendingPhotos();
    await client.photo.update({ where: { id: confirmed }, data: { status: PhotoStatus.READY } });

    await client.photo.updateMany({ where: { eventId }, data: { createdAt: new Date(Date.now() - 25 * HOUR_MS) } });
    await service.cleanupStalePendingPhotos();

    expect(await left()).toEqual([confirmed]);
    expect(landed.has(abandoned)).toBe(true);
  });
});
