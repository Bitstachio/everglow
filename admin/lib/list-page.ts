import { z } from "zod";

/**
 * A page of a list whose server gives only the cursor of the next page. The way back is the cursors that led here, so
 * the address carries them: Previous then works after a reload, in a shared link and in a new tab.
 */
export type ListPage = {
  number: number;
  /** Where the latest pages start, this one last. Empty on the first page, which starts at the start. */
  cursors: string[];
};

export const firstPage: ListPage = { number: 1, cursors: [] };

/** Keeps the address short enough for every browser and chat. Further back than this there is only the first page. */
const KEPT_CURSORS = 10;

const cursorsSchema = z.array(z.string().min(1).max(255));
const numberSchema = z.coerce.number().int().min(1).max(100_000).catch(1);

type SearchParams = Record<string, string | string[] | undefined>;

/** Anyone can write anything in the address: cursors that can't be right mean the first page. */
export const readPage = ({ page, after = [] }: SearchParams): ListPage => {
  const { data: cursors = [] } = cursorsSchema.safeParse([after].flat());
  if (cursors.length === 0) return firstPage;
  // A page can't come sooner than the cursors that led to it.
  const number = Math.max(numberSchema.parse(page), cursors.length + 1);
  return { number, cursors: cursors.slice(-KEPT_CURSORS) };
};

/** Adds the page to an address. The first page adds nothing. */
export const writePage = (params: URLSearchParams, { number, cursors }: ListPage) => {
  if (cursors.length === 0) return;
  params.set("page", String(number));
  for (const cursor of cursors) params.append("after", cursor);
};

/** What to ask the server for. Null is the first page. */
export const cursorOf = ({ cursors }: ListPage) => cursors.at(-1) ?? null;

export const nextPage = ({ number, cursors }: ListPage, nextCursor: string): ListPage => ({
  number: number + 1,
  cursors: [...cursors, nextCursor].slice(-KEPT_CURSORS),
});

/** Null when there is none, or when it is further back than the address remembers. */
export const previousPage = ({ number, cursors }: ListPage): ListPage | null => {
  if (number === 2) return firstPage;
  return cursors.length > 1 ? { number: number - 1, cursors: cursors.slice(0, -1) } : null;
};
