/**
 * Asking for upload URLs with request keys, against a real Postgres: a request
 * sent again takes its space once, also when both arrive together. Every other
 * suite mocks the transaction this depends on. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { PhotoStatus, Prisma, PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { UploadFileDto } from "src/photos/dto/create-upload-urls.dto";
import { photoCopiesLockKey } from "src/photos/photo-copies";
import { PhotoStorageService } from "src/photos/photo-storage.service";
import { UPLOAD_URL_TTL_SECONDS } from "src/photos/photos.constants";
import { PhotosService } from "src/photos/photos.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { lockForTransaction } from "src/prisma/advisory-lock";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
  untilOneWaits,
} from "./helpers";

const SUB_PREFIX = "dbtest|photokeys|";
const FILE_BYTES = 1024;

const s3 = { getPresignedUploadUrl: jest.fn(({ key }: { key: string }) => Promise.resolve(`https://put/${key}`)) };

const serviceOn = (client: PrismaClient) =>
  new PhotosService(
    client as never,
    new AbilityFactory(client as never),
    s3 as never,
    new PhotoStorageService(client as never, new EventPlanService(client as never), quietLogger() as never),
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    quietLogger() as never,
  );

const codeOf = (request: Promise<unknown>) =>
  request.then(
    () => "succeeded",
    (error: unknown) => (error instanceof ApiException ? (error.getResponse() as { code: string }).code : error),
  );

describeDbSuite("photo request keys")("photo request keys against Postgres", () => {
  const clients = [newClient(), newClient()];
  const [a, b] = clients;
  const eventIds: string[] = [];
  let uploader: string;
  let eventId: string;

  const files = (count: number): UploadFileDto[] =>
    Array.from({ length: count }, () => ({
      contentType: "image/jpeg",
      sizeBytes: FILE_BYTES,
      requestKey: randomUUID(),
    }));

  const idsOf = (slots: { photoId: string }[]) => slots.map(({ photoId }) => photoId);

  const held = async () => {
    const { _count, _sum } = await a.photo.aggregate({ where: { eventId }, _count: true, _sum: { sizeBytes: true } });
    return { photos: _count, bytes: _sum.sizeBytes ?? 0 };
  };

  const newEvent = async (...members: string[]) => {
    const id = await createEvent(a);
    eventIds.push(id);
    for (const member of members) await addMember(a, id, member, "PARTICIPANT");
    return id;
  };

  beforeEach(async () => {
    uploader = await createUser(a, SUB_PREFIX);
    eventId = await newEvent(uploader);
  });

  afterAll(async () => {
    await cleanUp(a, eventIds, SUB_PREFIX);
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  it("takes the space once for the same request sent again", async () => {
    const batch = files(20);

    const first = await serviceOn(a).createUploadSlots(eventId, uploader, batch);
    const second = await serviceOn(b).createUploadSlots(eventId, uploader, batch);

    expect(idsOf(second)).toEqual(idsOf(first));
    expect(second.map(({ uploadUrl }) => uploadUrl)).toEqual(first.map(({ uploadUrl }) => uploadUrl));
    expect(await held()).toEqual({ photos: 20, bytes: 20 * FILE_BYTES });
  });

  it("takes the space once for the same request sent six times at once, on two API instances", async () => {
    const batch = files(5);

    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, i) => serviceOn(clients[i % 2]).createUploadSlots(eventId, uploader, batch)),
    );

    expect(new Set(answers.map((slots) => idsOf(slots).join())).size).toBe(1);
    expect(await held()).toEqual({ photos: 5, bytes: 5 * FILE_BYTES });
  });

  it("adds only the new files when a repeat also brings others, in the order asked", async () => {
    const [one, two, three] = files(3);
    const [first, second] = idsOf(await serviceOn(a).createUploadSlots(eventId, uploader, [one, two]));

    const answer = idsOf(await serviceOn(b).createUploadSlots(eventId, uploader, [two, three, one]));

    expect([answer[0], answer[2]]).toEqual([second, first]);
    expect(await held()).toEqual({ photos: 3, bytes: 3 * FILE_BYTES });
  });

  it("renews the same photo once the first URL has run out, on two API instances at once", async () => {
    const [file] = files(1);
    const [first] = await serviceOn(a).createUploadSlots(eventId, uploader, [file]);
    const ranOut = new Date(Date.now() - UPLOAD_URL_TTL_SECONDS * 1000);
    await a.photo.update({ where: { id: first.photoId }, data: { createdAt: ranOut } });

    const answers = await Promise.all(
      clients.map((client) => serviceOn(client).createUploadSlots(eventId, uploader, [file])),
    );

    expect(new Set(answers.flatMap(idsOf))).toEqual(new Set([first.photoId]));
    const renewed = await a.photo.findUniqueOrThrow({ where: { id: first.photoId } });
    expect(renewed.createdAt.getTime()).toBeGreaterThan(ranOut.getTime());
    expect(await held()).toEqual({ photos: 1, bytes: FILE_BYTES });
  });

  it("frees the key when its photo was released, and refuses it once the photo is in the event", async () => {
    const [file] = files(1);
    const [released] = await serviceOn(a).createUploadSlots(eventId, uploader, [file]);
    await a.photo.delete({ where: { id: released.photoId } });

    const [again] = await serviceOn(a).createUploadSlots(eventId, uploader, [file]);
    expect(again.photoId).not.toBe(released.photoId);

    await a.photo.update({ where: { id: again.photoId }, data: { status: PhotoStatus.READY } });
    expect(await codeOf(serviceOn(a).createUploadSlots(eventId, uploader, [file]))).toBe("UPLOAD_REQUEST_KEY_USED");
    expect(await held()).toEqual({ photos: 1, bytes: FILE_BYTES });
  });

  it("refuses a key that names another file, and reserves nothing of that request", async () => {
    const [file, other] = files(2);
    await serviceOn(a).createUploadSlots(eventId, uploader, [file]);
    const otherEvent = await newEvent(uploader);

    const bigger = { ...file, sizeBytes: FILE_BYTES + 1 };
    expect(await codeOf(serviceOn(a).createUploadSlots(eventId, uploader, [other, bigger]))).toBe(
      "UPLOAD_REQUEST_KEY_USED",
    );
    expect(await codeOf(serviceOn(a).createUploadSlots(otherEvent, uploader, [file]))).toBe("UPLOAD_REQUEST_KEY_USED");
    expect(await held()).toEqual({ photos: 1, bytes: FILE_BYTES });
  });

  it("gives one of two events the photo when both are asked with the same key at the same moment", async () => {
    const [file] = files(1);
    const events = [eventId, await newEvent(uploader)];

    const outcomes = await Promise.all(
      events.map((id, i) => codeOf(serviceOn(clients[i]).createUploadSlots(id, uploader, [file]))),
    );

    expect(outcomes.sort()).toEqual(["UPLOAD_REQUEST_KEY_USED", "succeeded"]);
    expect(await a.photo.count({ where: { eventId: { in: events } } })).toBe(1);
  });

  /** Photos reserved earlier for these files, whose upload URLs have run out. */
  const reservedLongAgo = async (batch: UploadFileDto[]) => {
    const ids = idsOf(await serviceOn(a).createUploadSlots(eventId, uploader, batch));
    const ranOut = new Date(Date.now() - UPLOAD_URL_TTL_SECONDS * 1000);
    await a.photo.updateMany({ where: { id: { in: ids } }, data: { createdAt: ranOut } });
    return ids;
  };

  /**
   * Asks for `batch` while another request makes `change`, begun before the
   * batch looks at its photos. Once the batch waits for it, it goes on with
   * `rest`, if any, and is saved.
   */
  const askDuring = async (
    batch: UploadFileDto[],
    change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    rest?: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) => {
    let saved: Promise<unknown> = Promise.resolve();
    const interrupted = changedAfter(b, "RequestKey", "findMany", async () => {
      await new Promise<void>((begun, failed) => {
        saved = a.$transaction(async (tx) => {
          await change(tx);
          begun();
          await untilOneWaits(a);
          await rest?.(tx);
        });
        saved.catch(failed);
      });
    });
    const outcome = await outcomeOf(serviceOn(interrupted as PrismaClient).createUploadSlots(eventId, uploader, batch));
    await saved;
    return outcome;
  };

  it("refuses the key when the photo is confirmed while its URL is being renewed", async () => {
    const [file] = files(1);
    const [id] = await reservedLongAgo([file]);

    const outcome = await askDuring([file], (tx) =>
      tx.photo.update({ where: { id }, data: { status: PhotoStatus.READY } }),
    );

    expect(outcome).toBe("UPLOAD_REQUEST_KEY_USED");
  });

  it("reserves the file anew when the photo is deleted while its URL is being renewed", async () => {
    const [file] = files(1);
    const [id] = await reservedLongAgo([file]);

    const outcome = await askDuring([file], (tx) => tx.photo.delete({ where: { id } }));

    expect(outcome).toBe("succeeded");
    expect(await a.photo.count({ where: { eventId, id: { not: id } } })).toBe(1);
  });

  it("answers 404 when the event is deleted while a batch renews one photo and adds another", async () => {
    const [old, added] = files(2);
    await reservedLongAgo([old]);

    const outcome = await askDuring([old, added], (tx) => tx.event.delete({ where: { id: eventId } }));

    expect(outcome).toBeInstanceOf(NotFoundException);
  });

  describe("while it waits for a photo", () => {
    // Many, since Postgres finds them in an order of its own: hardly ever the first by id first.
    const MANY = 20;

    /** Takes the photos for a write, and fails when another request has one. */
    const take = (tx: Prisma.TransactionClient, ids: string[]) =>
      tx.$queryRaw`SELECT 1 FROM "Photo" WHERE "id" = ANY (${ids}::uuid[]) FOR UPDATE NOWAIT`;

    it("holds none that a confirm by the same person comes to later", async () => {
      const asked = files(MANY);
      const ids = (await reservedLongAgo(asked)).sort();
      const confirm = async (tx: Prisma.TransactionClient) => {
        await lockForTransaction(tx, photoCopiesLockKey(eventId, uploader));
        await take(tx, ids.slice(-1));
      };

      expect(await askDuring(asked, confirm, (tx) => take(tx, ids))).toBe("succeeded");
    });

    it("holds none that a job removing many comes to later", async () => {
      const asked = files(MANY);
      const ids = (await reservedLongAgo(asked)).sort();
      const removeFirst = (tx: Prisma.TransactionClient) => take(tx, ids.slice(0, 1));

      expect(await askDuring(asked, removeFirst, (tx) => take(tx, ids))).toBe("succeeded");
    });
  });

  it("lets the event be deleted once a batch that has its photos is done", async () => {
    const [old, added] = files(2);
    await reservedLongAgo([old]);

    let deleted: Promise<unknown> = Promise.resolve();
    const interrupted = changedAfter(b, "Photo", "updateMany", async () => {
      deleted = outcomeOf(
        a.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "Event" WHERE "id" = ${eventId}::uuid FOR UPDATE`;
          await tx.event.delete({ where: { id: eventId } });
        }),
      );
      // The delete waits first, so in a deadlock it is the one Postgres ends.
      await untilOneWaits(a);
    });
    const request = serviceOn(interrupted as PrismaClient).createUploadSlots(eventId, uploader, [old, added]);

    expect(await outcomeOf(request)).toBe("succeeded");
    expect(await deleted).toBe("succeeded");
  });

  it("gives another person their own photo for the same key", async () => {
    const guest = await createUser(a, SUB_PREFIX);
    await addMember(a, eventId, guest, "PARTICIPANT");
    const [file] = files(1);

    const [mine] = await serviceOn(a).createUploadSlots(eventId, uploader, [file]);
    const [theirs] = await serviceOn(a).createUploadSlots(eventId, guest, [file]);

    expect(theirs.photoId).not.toBe(mine.photoId);
    expect(await held()).toEqual({ photos: 2, bytes: 2 * FILE_BYTES });
  });

  it("reserves every time for an app that sends no keys", async () => {
    const batch = files(2).map(({ contentType, sizeBytes }) => ({ contentType, sizeBytes }));

    await serviceOn(a).createUploadSlots(eventId, uploader, batch);
    await serviceOn(a).createUploadSlots(eventId, uploader, batch);

    expect(await held()).toEqual({ photos: 4, bytes: 4 * FILE_BYTES });
  });

  it("refuses a cross-event expired key replay without locking or modifying the other event's photo", async () => {
    const otherEventId = await createEvent(a);
    try {
      await addMember(a, otherEventId, uploader, "PARTICIPANT");
      const [file] = files(1);
      const [photoId] = await reservedLongAgo([file]);
      const before = await a.photo.findUniqueOrThrow({ where: { id: photoId }, select: { createdAt: true } });

      // Hold FOR UPDATE on Event A's photo while Event B replays the same requestKey:
      // Event B must fail with UPLOAD_REQUEST_KEY_USED immediately without blocking on Event A's lock.
      let release!: () => void;
      const locked = new Promise<void>((resolve) => {
        void a.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "Photo" WHERE "id" = ${photoId}::uuid FOR UPDATE`;
          resolve();
          await new Promise<void>((done) => (release = done));
        });
      });
      await locked;
      try {
        const replay = serviceOn(b).createUploadSlots(otherEventId, uploader, [file]);
        expect(await outcomeOf(replay)).toBe("UPLOAD_REQUEST_KEY_USED");
      } finally {
        release();
      }

      const after = await a.photo.findUniqueOrThrow({ where: { id: photoId }, select: { createdAt: true } });
      expect(after.createdAt.getTime()).toBe(before.createdAt.getTime());
    } finally {
      await a.event.deleteMany({ where: { id: otherEventId } });
    }
  });
});
