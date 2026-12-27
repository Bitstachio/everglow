import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { type Actor, enterWork, stopAgentsOf } from "@/features/work/access";
import { WorkError } from "@/features/work/work-error";
import type { Staff } from "@/lib/api/admin-me";
import { getAuth0 } from "@/lib/auth/auth0";
import { NO_ACCESS_PATH, signInUrl } from "@/lib/auth/paths";
import { getAccess } from "@/lib/auth/staff";

/** Who the sidebar names. No role means they aren't staff and may use only the tracker. */
type Account = { name: string | null; username: string | null; role: Staff["role"] | null };

type WorkAccess =
  | { status: "in"; actor: Actor; account: Account }
  /**
   * The tracker itself can't say: there is no database, it doesn't answer, or their role is newer than this dashboard.
   * No account when they aren't staff.
   */
  | { status: "down"; reason: "NOT_CONFIGURED" | "UNAVAILABLE" | "NEW_ROLE"; account: Account | null }
  | { status: "signed-out" }
  | { status: "no-access"; reason: "not-staff" | "suspended" };

const enter = async (staff: Staff | null): Promise<WorkAccess> => {
  const subject = (await getAuth0().getSession())?.user.sub;
  if (!subject) return { status: "signed-out" };

  try {
    const { actor, name, handle } = await enterWork({ subject, staff });
    return { status: "in", actor, account: staff ?? { name, username: handle, role: null } };
  } catch (error) {
    if (!(error instanceof WorkError)) throw error;
    if (error.code === "NO_ACCESS") return { status: "no-access", reason: "not-staff" };
    if (error.code !== "NOT_CONFIGURED" && error.code !== "UNAVAILABLE") throw error;
    // An outage belongs in the log. A tracker that was never set up is a choice.
    if (error.code === "UNAVAILABLE") console.error(error.message);
    return { status: "down", reason: error.code, account: staff };
  }
};

/** A suspended person's agents stop too. When the tracker is down they can't do anything either way. */
const stopAgents = async () => {
  const subject = (await getAuth0().getSession())?.user.sub;
  if (!subject) return;
  try {
    await stopAgentsOf(subject);
  } catch (error) {
    if (!(error instanceof WorkError)) throw error;
    if (error.code !== "NOT_CONFIGURED") console.error(error.message);
  }
};

/**
 * Who this is to the tracker, once per page view. The Everglow API is asked first, and the tracker only after one of
 * two clear answers: "staff", or "not staff", which is the only thing passed on as `staff: null`. A suspended account
 * or an ended session stops here, and an outage throws, as it does for every other page. Only a suspension is a reason
 * to stop someone's agents: the other two say nothing about the person.
 */
export const getWorkAccess = cache(async (): Promise<WorkAccess> => {
  const access = await getAccess();
  // The API doesn't guard the tracker, so nobody comes in by a role we don't understand. Nothing they have is taken away.
  if (access.status === "staff" && access.staff.role === "UNKNOWN") {
    return { status: "down", reason: "NEW_ROLE", account: access.staff };
  }
  if (access.status === "staff") return enter(access.staff);
  if (access.status === "no-access" && access.reason === "not-staff") return enter(null);
  if (access.status === "no-access") await stopAgents();
  return access;
});

/**
 * Call it first in every page of the tracker, for the same reasons as requireStaff(). Staff get an answer even when
 * the tracker is down, because the rest of the dashboard still works for them: show TrackerDown then.
 */
export const requireWork = async () => {
  const access = await getWorkAccess();
  if (access.status === "in") return access;
  if (access.status === "down" && access.account) return { ...access, account: access.account };
  redirect(access.status === "signed-out" ? signInUrl({ notice: "ended" }) : NO_ACCESS_PATH);
};
