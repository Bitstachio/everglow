/**
 * Cover URLs are re-signed on every fetch and expire after 15 minutes, so the
 * full URL is useless as a cache key. The path names the uploaded object
 * (`event-covers/{eventId}/{uploadId}`) and only changes when the cover does.
 */
export const getEventCoverCacheKey = (eventId: string, uri: string): string => {
  const path = uri.split("?")[0];
  return `event-cover:${eventId}:${path}`;
};
