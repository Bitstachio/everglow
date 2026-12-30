import { isExpiredLinkRefusal, isMissingPicture } from "./missing-picture";

const android = (cause: string) => `Failed to load resource\nThere was 1 root cause:\n${cause}`;

test.each([
  "Download marked as failed because of invalid response status code 403",
  "Download marked as failed because of invalid response status code 404",
  android("com.bumptech.glide.load.HttpException(Forbidden, status code: 403)"),
  android("com.bumptech.glide.load.HttpException(Not Found, status code: 404)"),
])("a picture that isn't there: %s", (error) => {
  expect(isMissingPicture(error)).toBe(true);
});

test.each([
  "The request timed out.",
  "The Internet connection appears to be offline.",
  "Download marked as failed because of invalid response status code 503",
  android("java.net.SocketTimeoutException(timeout)"),
  android("com.bumptech.glide.load.HttpException(Slow Down, status code: 503)"),
  "Unknown error",
])("a failure that says nothing about the picture: %s", (error) => {
  expect(isMissingPicture(error)).toBe(false);
});

describe("a refusal because the link expired", () => {
  const link = "https://bucket/a.webp?X-Amz-Date=20261228T120000Z&X-Amz-Expires=900&X-Amz-Signature=a";
  const forbidden = android("com.bumptech.glide.load.HttpException(Forbidden, status code: 403)");

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("goes by the time in the link", () => {
    jest.setSystemTime(new Date("2026-12-28T12:14:59Z"));
    expect(isExpiredLinkRefusal(forbidden, link)).toBe(false);
    jest.setSystemTime(new Date("2026-12-28T12:15:00Z"));
    expect(isExpiredLinkRefusal(forbidden, link)).toBe(true);
  });

  test("is a 403 only, on a link that has a time", () => {
    jest.setSystemTime(new Date("2026-12-28T13:00:00Z"));
    expect(isExpiredLinkRefusal(forbidden.replace("403", "404"), link)).toBe(false);
    expect(isExpiredLinkRefusal("The request timed out.", link)).toBe(false);
    expect(isExpiredLinkRefusal(forbidden, "https://bucket/a.webp")).toBe(false);
  });
});
