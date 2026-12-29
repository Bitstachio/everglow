import { isMissingPicture } from "./missing-picture";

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
