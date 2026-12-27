import "server-only";
import type { Actor } from "@/features/work/access";
import { getIssue } from "@/features/work/get-issue";
import { WorkError } from "@/features/work/work-error";

/** For a page: null when there is no such issue, also when what stands in the address isn't a key at all. */
export const findIssue = async (actor: Actor, key: string) => {
  try {
    return await getIssue(actor, key);
  } catch (error) {
    if (error instanceof WorkError && error.code === "NOT_FOUND") return null;
    throw error;
  }
};
