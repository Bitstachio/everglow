// The SDK waits forever by default. These bound one attempt; it makes up to three, with a pause between them.
export const S3_CONNECT_TIMEOUT_MS = 2_000;
/** Until S3 starts to answer. Reading the answer's body is not counted. */
export const S3_REQUEST_TIMEOUT_MS = 5_000;
/** The same for a copy or a large batch of deletes, which S3 finishes before it answers. */
export const S3_BULK_REQUEST_TIMEOUT_MS = 30_000;
/** A batch of deletes with more keys than this is large. A photo has three. */
export const S3_BULK_DELETE_KEYS = 100;
