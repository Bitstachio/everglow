/**
 * The link of a photo that comes from a list saved on this phone, where no
 * links are kept. Its picture is found by its cache key; one that isn't on the
 * phone fails at once, on the phone itself.
 */
const SAVED_LINK = "https://127.0.0.1:9/saved/";

export const savedLink = (name: string) => `${SAVED_LINK}${name}`;

/** Whether to wait for the API's answer, which has a real link. */
export const isSavedLink = (uri: string) => uri.startsWith(SAVED_LINK);
