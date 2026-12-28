/**
 * The rows whose `relation` is still there. Prisma reads a relation with a
 * second query, so one deleted in between is null, although the types say it
 * can't be.
 */
export const withPresentRelation = <K extends string, T extends Record<K, object | null>>(
  rows: T[],
  relation: K,
): T[] => rows.filter((row) => row[relation] !== null);
