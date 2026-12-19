import { S3Service } from "src/sdk/aws/s3/s3.service";
import { hashPhotoOriginals } from "./photo-hashing";
import { PHOTO_HASH_CONCURRENCY, PHOTO_HASH_TIMEOUT_MS } from "./photos.constants";

describe("hashPhotoOriginals", () => {
  let s3Service: { sha256OfObject: jest.Mock };

  const photo = (index: number) => ({ id: `photo-${index}`, s3Key: `photos/event/photo-${index}` });
  const hashOf = (key: string) => key.replace(/\D/g, "").padStart(64, "0");
  const hash = (photos: { id: string; s3Key: string }[]) =>
    hashPhotoOriginals(s3Service as unknown as S3Service, photos);

  beforeEach(() => {
    s3Service = { sha256OfObject: jest.fn((key: string) => Promise.resolve(hashOf(key))) };
  });

  it("reads at most PHOTO_HASH_CONCURRENCY originals at once", async () => {
    const photos = Array.from({ length: PHOTO_HASH_CONCURRENCY * 2 + 1 }, (_, index) => photo(index));
    let inFlight = 0;
    let peak = 0;
    s3Service.sha256OfObject.mockImplementation((key: string) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      // Each read stays in flight until the next turn of the event loop, so overlapping reads are counted.
      return new Promise((resolve) =>
        setImmediate(() => {
          inFlight -= 1;
          resolve(hashOf(key));
        }),
      );
    });

    const hashes = await hash(photos);

    expect(peak).toBe(PHOTO_HASH_CONCURRENCY);
    expect(s3Service.sha256OfObject).toHaveBeenCalledTimes(photos.length);
    expect(hashes.size).toBe(photos.length);
    for (const each of photos) expect(hashes.get(each.id)).toBe(hashOf(each.s3Key));
  });

  it("gives a null hash only to the photo whose read failed and keeps the others", async () => {
    const photos = [photo(1), photo(2), photo(3)];
    s3Service.sha256OfObject.mockImplementation((key: string) =>
      key === photos[1].s3Key ? Promise.reject(new Error("read timed out")) : Promise.resolve(hashOf(key)),
    );

    const hashes = await hash(photos);

    expect(hashes).toEqual(
      new Map([
        [photos[0].id, hashOf(photos[0].s3Key)],
        [photos[1].id, null],
        [photos[2].id, hashOf(photos[2].s3Key)],
      ]),
    );
  });

  it("passes PHOTO_HASH_TIMEOUT_MS to every read", async () => {
    const photos = [photo(1), photo(2)];

    await hash(photos);

    expect(s3Service.sha256OfObject).toHaveBeenCalledTimes(photos.length);
    for (const each of photos) {
      expect(s3Service.sha256OfObject).toHaveBeenCalledWith(each.s3Key, { timeoutMs: PHOTO_HASH_TIMEOUT_MS });
    }
  });

  it("returns an empty map and reads nothing for no photos", async () => {
    await expect(hash([])).resolves.toEqual(new Map());

    expect(s3Service.sha256OfObject).not.toHaveBeenCalled();
  });
});
