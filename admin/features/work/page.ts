import { z } from "zod";
import { WorkError } from "@/features/work/work-error";
import { firstPage, readPage } from "@/lib/list-page";

/** Where a page ended: the time and the id of its last row. The id decides between rows with the same time. */
type Position = { at: Date; id: string };

const positionSchema = z.tuple([z.iso.datetime(), z.uuid()]);

const writeCursor = ({ at, id }: Position) => Buffer.from(JSON.stringify([at.toISOString(), id])).toString("base64url");

/** A cursor comes back from the browser or an agent, so it can hold anything. */
export const readCursor = (cursor: string | null | undefined): Position | null => {
  if (!cursor) return null;
  try {
    const [at, id] = positionSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
    return { at: new Date(at), id };
  } catch {
    throw new WorkError("INVALID_INPUT", { fields: ["cursor"] });
  }
};

const isCursor = (value: string) => {
  try {
    return readCursor(value) !== null;
  } catch {
    return false;
  }
};

/** The page in the address, or the first one when the tracker wouldn't know its cursors. */
export const readTrackerPage = (params: Parameters<typeof readPage>[0]) => {
  const page = readPage(params);
  return page.cursors.every(isCursor) ? page : firstPage;
};

export const pageSchema = z.strictObject({
  cursor: z.string().max(200).nullish(),
  limit: z.int().min(1).max(100).default(50),
});

export type PageInput = z.input<typeof pageSchema>;

/** Read `limit + 1` rows, newest first, and pass them here: the extra one is how we know there is a next page. */
export const toPage = <Row>(rows: Row[], limit: number, positionOf: (row: Row) => Position) => {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { page, nextCursor: last && rows.length > limit ? writeCursor(positionOf(last)) : null };
};
