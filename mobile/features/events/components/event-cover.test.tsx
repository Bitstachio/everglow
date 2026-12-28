import { getEventCoverCacheKey } from "./event-cover";

const uri = "https://bucket.example.com/event-covers/event-1/upload-1?X-Amz-Signature=abc";

test("caches by event and uploaded object, not by the signed URL", () => {
  expect(getEventCoverCacheKey("event-1", uri)).toBe(
    "event-cover:event-1:https://bucket.example.com/event-covers/event-1/upload-1",
  );
  expect(getEventCoverCacheKey("event-1", uri.replace("abc", "def"))).toBe(getEventCoverCacheKey("event-1", uri));
});
