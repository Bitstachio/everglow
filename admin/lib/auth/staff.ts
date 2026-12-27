import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAdminMe, type Staff } from "@/lib/api/admin-me";
import { ApiError } from "@/lib/api/api-error";
import { NO_ACCESS_PATH, signInUrl } from "@/lib/auth/paths";

type Access =
  | { status: "staff"; staff: Staff }
  | { status: "signed-out" }
  | { status: "no-access"; reason: "not-staff" | "suspended" };

/**
 * Asks the API who this is, once per page view. Throws when the API gives no clear answer: an outage must show the
 * error screen, never pass for access or for a refusal.
 */
export const getAccess = cache(async (): Promise<Access> => {
  try {
    return { status: "staff", staff: await getAdminMe() };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.status === 401) return { status: "signed-out" };
    // The API's one answer for an account without a role and for no Everglow account at all. The tracker lets some of
    // these people in, so nothing vaguer may pass for it.
    if (error.status === 403 && error.code === "PLATFORM_MODERATOR_ONLY") {
      return { status: "no-access", reason: "not-staff" };
    }
    if (error.code === "ACCOUNT_SUSPENDED") return { status: "no-access", reason: "suspended" };
    throw error;
  }
});

/**
 * Call it first in every staff page. A layout isn't enough: Next.js renders the page even when its layout refuses,
 * and doesn't run the layout again when moving between pages.
 */
export const requireStaff = async (): Promise<Staff> => {
  const access = await getAccess();
  if (access.status === "staff") return access.staff;
  // The sign-in page waits for a click, so a token the API keeps refusing can't loop.
  redirect(access.status === "signed-out" ? signInUrl({ notice: "ended" }) : NO_ACCESS_PATH);
};
