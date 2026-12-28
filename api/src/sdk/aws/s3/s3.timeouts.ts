// The SDK waits forever by default. These bound one attempt; it makes up to three, with a pause between them.
export const S3_CONNECT_TIMEOUT_MS = 2_000;
/** Until S3 starts to answer. Reading the answer's body is not counted. */
export const S3_REQUEST_TIMEOUT_MS = 5_000;
/** For all of an object that is read through the API, since a body can stall halfway. Enough for a large photo on a slow line. */
export const S3_STREAM_TIMEOUT_MS = 120_000;
/** Until S3 answers a copy or a large batch of deletes, which it finishes first. */
export const S3_BULK_REQUEST_TIMEOUT_MS = 30_000;
/** A batch of deletes with more keys than this is large. A photo has three. */
export const S3_BULK_DELETE_KEYS = 100;
