/** What expo-image says of a picture the storage doesn't have, or whose link expired: an iPhone's words. A new one each time, as events keep the object. */
export const missingPicture = () => ({
  nativeEvent: { error: "Download marked as failed because of invalid response status code 403" },
});

/** And of a bad network. */
export const networkFailure = () => ({ nativeEvent: { error: "The request timed out." } });
