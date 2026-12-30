/**
 * Whether a picture failed to load because it isn't there, going by the text
 * of expo-image's `onError`, the only thing it says. Both phones name the
 * status in it: "invalid response status code 403" on an iPhone, "status code:
 * 403" on Android. The storage answers 403 or 404 for a file that doesn't
 * exist, and 403 for an expired link. Anything else, such as a time-out, says
 * nothing about the file.
 */
export const isMissingPicture = (error: string) => /status code:? 40[34]\b/.test(error);

const SIGNED_AT = /[?&]X-Amz-Date=(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/;
const LIFETIME_SECONDS = /[?&]X-Amz-Expires=(\d+)/;

/**
 * Whether a refusal says nothing about the picture, because its link had
 * expired: a 403 on a link that is past the time written in it. Going by the
 * phone's clock, so a caller must not wait for ever on this alone.
 */
export const isExpiredLinkRefusal = (error: string, link: string) => {
  const signedAt = SIGNED_AT.exec(link);
  const lifetime = LIFETIME_SECONDS.exec(link);
  if (!signedAt || !lifetime || !/status code:? 403\b/.test(error)) return false;
  const [, year, month, day, hour, minute, second] = signedAt;
  const expiresAt = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) + Number(lifetime[1]) * 1000;
  return Date.now() >= expiresAt;
};
