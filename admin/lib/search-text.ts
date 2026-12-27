/** Something to see: not only spaces, combining marks or characters that format the ones around them. */
const VISIBLE = /[^\p{C}\p{Z}\p{M}]/u;

/** Control characters, and the two that turn the text around them. No name or title can have one. */
const IMPOSSIBLE = /[\p{Cc}\u202d\u202e]/u;

/** What someone searched for, or null for nothing. */
export const readSearch = (value: unknown) => (typeof value === "string" && value.trim()) || null;

/** Whether any name could have this in it. The API refuses to look for the rest, so there is no need to ask it. */
export const canMatch = (search: string, maxLength: number) =>
  search.length <= maxLength && VISIBLE.test(search) && !IMPOSSIBLE.test(search);
