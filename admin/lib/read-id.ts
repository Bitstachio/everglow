import { z } from "zod";

/** The ID someone typed, pasted or put in the address, or null when it isn't one. */
export const readId = (value: string): string | null => {
  const result = z.uuid().safeParse(value.trim().toLowerCase());
  return result.success ? result.data : null;
};
