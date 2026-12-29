/**
 * Whether a picture failed to load because it isn't there, going by the text
 * of expo-image's `onError`, the only thing it says. Both phones name the
 * status in it: "invalid response status code 403" on an iPhone, "status code:
 * 403" on Android. The storage answers 403 or 404 for a file that doesn't
 * exist, and 403 for an expired link. Anything else, such as a time-out, says
 * nothing about the file.
 */
export const isMissingPicture = (error: string) => /status code:? 40[34]\b/.test(error);
