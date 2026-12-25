/** "1,234", the same on the server and in every browser. */
export const formatCount = (count: number) => count.toLocaleString("en-US");

/** "1 photo", "1,204 photos". */
export const countPhotos = (count: number) => `${formatCount(count)} photo${count === 1 ? "" : "s"}`;
