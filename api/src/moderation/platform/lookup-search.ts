import { isUUID } from "class-validator";

/** What a moderator typed in a search box: one row by its id, or the rows whose name contains the text. */
export type LookupSearch = { id: string } | { text: string };

export const parseLookupSearch = (q: string): LookupSearch => {
  const text = q.trim();
  return isUUID(text) ? { id: text } : { text };
};

/**
 * Text to look for with Prisma's `contains`, which passes `%` and `_` on to
 * LIKE as wildcards. Usernames are full of `_`.
 */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");
