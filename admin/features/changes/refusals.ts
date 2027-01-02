import type { Refusal } from "@/components/ui/confirm-dialog";
import type { LastStaffChangeDto } from "@/lib/api/generated";
import { formatAgo, serverNow } from "@/lib/time";

/** Ours, for a suspension from a report that Everglow refuses because the event would go with it. */
export const SUSPENSION_DELETES = "SUSPENSION_DELETES";

/**
 * Nobody decides their own case. When every moderator is part of one, it waits until someone who isn't has the role.
 * No page knows whether another moderator is free, so this is said to everyone who has to step back.
 */
export const IF_NONE_CAN = "If none can, whoever runs Everglow has to give someone else the role.";

/**
 * These don't say that nothing was done: a browser can send a request again by itself, and then the refusal is of the
 * second one, after the first one worked. An ended sign-in is the exception, since it turns away both.
 */
const refusals = {
  /** Ours: these values never went to Everglow. */
  INVALID: { message: "Everglow can’t take this as it is, so nothing was sent.", next: "stop" },
  [SUSPENSION_DELETES]: {
    message:
      "Nobody is in this event any more, so suspending it now would delete it. Suspend it on the event’s page, which says what goes.",
    next: "stop",
  },
  REPORT_ALREADY_RESOLVED: {
    message: "This report is closed already. Reload to see how.",
    next: "reload",
  },
  REPORTED_MEMBER_GONE: {
    message:
      "Their account has been deleted since, so there is nobody to remove. Reload to see what is left to decide.",
    next: "reload",
  },
  REPORTED_PHOTO_GONE: {
    message: "There is no photo or picture left to remove. Reload to see what is left to decide.",
    next: "reload",
  },
  REPORTED_MEMBER_STILL_ACTIVE: {
    message:
      "They haven’t been removed from the event, and their account isn’t suspended. Do one of the two first, then uphold this.",
    next: "stop",
  },
  REPORTED_EVENT_STILL_ACTIVE: {
    message: "The event isn’t suspended. Suspend it first, then uphold this.",
    next: "stop",
  },
  NOT_FOUND: { message: "It doesn’t exist any more. Reload to see what is left.", next: "reload" },
  LAST_ORGANIZER: {
    message: "They are the event’s only organizer, so they can’t be removed. Suspend the event or the account instead.",
    next: "stop",
  },
  CANNOT_RESOLVE_OWN_REPORT: {
    message: `This is your own case: you filed a report on this, it is about you, or a report about you in the same event wasn’t dismissed. Another moderator has to decide it: send them the report’s ID. ${IF_NONE_CAN}`,
    next: "stop",
  },
  CANNOT_HANDLE_OWN_REPORT: {
    message: `This is about you. Another moderator has to handle it: send them the report’s ID. ${IF_NONE_CAN}`,
    next: "stop",
  },
  // The API doesn't say which of these it is, for an event or an account. So it lists them all, and is true for each.
  CANNOT_DECIDE_OWN_CASE: {
    message: `This is your own case: you organize the event or used to, you filed one of the open reports in it, or a report about you in it wasn’t dismissed. Another moderator has to do this. ${IF_NONE_CAN}`,
    next: "stop",
  },
  // The same for every account, so that it doesn't tell who filed the report. Never add who or what was asked about.
  OWN_REPORT_WAITS: {
    message: `A report about you is still open. Until another moderator has decided it, you can’t suspend or delete any account or remove its picture, or remove anyone from the event it is about. Another moderator has to do this. ${IF_NONE_CAN}`,
    next: "stop",
  },
  CANNOT_SUSPEND_MODERATOR: {
    message: "This account belongs to a moderator, and those can’t be suspended.",
    next: "stop",
  },
  CANNOT_DELETE_MODERATOR: {
    message: "This account belongs to a moderator, and those can’t be deleted here.",
    next: "stop",
  },
  ACCOUNT_DELETION_UNAVAILABLE: {
    message: "Everglow can’t delete accounts right now. Try again later.",
    next: "retry",
  },
  PLATFORM_MODERATOR_ONLY: { message: "Your account no longer has access.", next: "stop" },
  ACCOUNT_SUSPENDED: { message: "Your account no longer has access.", next: "stop" },
  UNAUTHORIZED: {
    message: "Your sign-in ended, so nothing was done. Sign in again in a new tab, then try again here.",
    next: "retry",
  },
  RATE_LIMIT_EXCEEDED: { message: "Too many requests. Try again in a minute.", next: "retry" },
} satisfies Record<string, Refusal>;

/** Whether the API said that this person may use none of the staff pages any more. */
export const isShutOut = ({ code }: { code: string }) =>
  code === "PLATFORM_MODERATOR_ONLY" || code === "ACCOUNT_SUSPENDED";

/** For when the answer got lost: the change may have been made, so nobody should send it again blindly. */
export const UNCERTAIN: Refusal = {
  message:
    "Everglow didn’t give a clear answer, so this may or may not have happened. Reload to see before you try again.",
  next: "reload",
};

/** For when a change gave no answer, by whyNoAnswer(). */
export const NO_ANSWER = {
  "signed-out": refusals.UNAUTHORIZED,
  "new-version": {
    message: "The dashboard was updated after you opened this page, so nothing was done. Reload, then try again.",
    next: "reload",
  },
  unknown: UNCERTAIN,
} satisfies Record<string, Refusal>;

/** Names a moderator only when the API is sure that it was one, and which. */
const describeChange = (last: LastStaffChangeDto | null) => {
  if (!last) return "This has changed since you opened the page, so it wasn’t done.";
  const ago = formatAgo(Date.parse(last.at), serverNow());
  const when = ago === "Just now" ? "just now" : ago;
  if (last.byCaller) return `You changed this yourself ${when}, maybe in another tab, so it wasn’t done from here.`;
  const { name, username } = last.by;
  return `${name && username ? `${name} (@${username})` : "Another moderator"} changed this ${when}, after you opened the page, so yours wasn’t done.`;
};

type ApiRefusal = { code: string; status: number | null; getLastChange?: () => LastStaffChangeDto | null };

/** The API's refusal in words that say what to do now. */
export const describeRefusal = ({ code, status, getLastChange }: ApiRefusal): Refusal => {
  if (code === "CHANGED_SINCE_SHOWN") {
    return {
      message: `${describeChange(getLastChange?.() ?? null)} Reload to see how it is now, then decide again.`,
      next: "reload",
    };
  }
  if (Object.hasOwn(refusals, code)) return refusals[code as keyof typeof refusals];
  // The API turned it down, for a reason this dashboard doesn't know.
  if (status !== null && status >= 400 && status < 500) {
    return { message: "Everglow didn’t accept this. Reload to see how things are now.", next: "reload" };
  }
  return UNCERTAIN;
};
