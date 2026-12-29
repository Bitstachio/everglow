/** What expo-image says of a picture the storage doesn't have, or whose link expired: an iPhone's words. A new one each time, as events keep the object. */
export const missingPicture = (status: 403 | 404 = 403) => ({
  nativeEvent: { error: `Download marked as failed because of invalid response status code ${status}` },
});

/** And of a bad network. */
export const networkFailure = () => ({ nativeEvent: { error: "The request timed out." } });
