import "server-only";
import { headers } from "next/headers";

/**
 * Whether this page is only drawn because an action was called on it. Next.js does that after every change that was
 * saved, and after any other action that asks for it or renews the session's cookie (lib/auth/session-limits.ts).
 */
export const isAfterAction = async () => (await headers()).has("next-action");
