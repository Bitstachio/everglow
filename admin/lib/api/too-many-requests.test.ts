import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/api-error";
import { describeLoadError } from "@/lib/api/too-many-requests";

const OTHERWISE = "Try again in a moment.";

describe("describeLoadError", () => {
  it.each([
    [1, "a minute"],
    [60, "a minute"],
    [61, "2 minutes"],
    [null, "a minute"],
  ])("says when to try again after Retry-After: %s", (retryAfter, wait) => {
    const { digest } = new ApiError({ code: "RATE_LIMIT_EXCEEDED", status: 429, retryAfter });
    // All that is left of it in the browser.
    const error = Object.assign(new Error("An error occurred in the Server Components render."), { digest });
    expect(describeLoadError(error, OTHERWISE)).toBe(`Too many requests in a short time. Try again in ${wait}.`);
  });

  it.each([
    ["another refusal", new ApiError({ code: "UNAVAILABLE", status: 503, retryAfter: 60 })],
    ["an error of this dashboard", Object.assign(new Error("failed"), { digest: "123456" })],
    ["something that is no error", "failed"],
  ])("changes nothing about %s", (_, error) => {
    expect(describeLoadError(error, OTHERWISE)).toBe(OTHERWISE);
  });
});
