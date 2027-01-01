import type { Response } from "express";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ObjectStream, S3Service } from "src/sdk/aws/s3/s3.service";

/** An image on its way to a moderator. */
export interface ImageStream {
  body: Readable;
  contentType: string;
  contentLength: number | null;
}

/**
 * Opens an image for a moderator once the look is in the audit log: what can't
 * be recorded isn't shown. Null when the object is gone, and nothing is
 * recorded then.
 */
export const openOnRecord = async (
  s3Service: S3Service,
  key: string,
  record: () => Promise<void>,
): Promise<ObjectStream | null> => {
  const object = await s3Service.getObjectStream(key);
  if (!object) return null;
  // Nothing reads the stream until the entry is saved, and a stream that
  // fails with nobody listening would end the process. The reader still
  // finds it closed.
  object.body.on("error", () => undefined);
  try {
    await record();
  } catch (error) {
    object.body.destroy();
    throw error;
  }
  return object;
};

/** Sends the bytes themselves, so there is no link to forward and each look is one request. */
export const sendImage = async (res: Response, image: ImageStream): Promise<void> => {
  res.status(200);
  res.setHeader("Content-Type", image.contentType);
  if (image.contentLength !== null) res.setHeader("Content-Length", String(image.contentLength));
  // Nothing on the way may keep a copy: not the moderator's browser, not a proxy.
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    await pipeline(image.body, res);
  } catch {
    // The moderator went away mid-stream, or S3 did; the headers are gone,
    // so there is nothing to answer. pipeline() has closed both ends.
  }
};
