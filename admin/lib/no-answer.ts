import { unstable_isUnrecognizedActionError as isFromOlderPage } from "next/navigation";
import { SESSION_OVER } from "@/lib/auth/session-over";

/**
 * Why a server action threw instead of answering. After "signed-out" and "new-version" it is certain that nothing was
 * done: the guard, or a server that no longer has this action, turned it away. After "unknown" it may have been done.
 */
export const whyNoAnswer = (error: unknown): "signed-out" | "new-version" | "unknown" => {
  if (isFromOlderPage(error)) return "new-version";
  return error instanceof Error && error.message === SESSION_OVER ? "signed-out" : "unknown";
};
