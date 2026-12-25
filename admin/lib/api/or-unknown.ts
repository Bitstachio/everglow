import { z } from "zod";

/**
 * For values that only explain something, which Everglow keeps adding to. One this dashboard hasn't heard of reads as
 * UNKNOWN, because refusing it would shut the whole page. Not for a value that decides what someone may do.
 */
export const orUnknown = <T extends z.ZodType>(known: T) => known.or(z.string().transform(() => "UNKNOWN" as const));
