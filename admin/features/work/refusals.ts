import type { WorkError, WorkErrorCode } from "@/features/work/work-error";

/** Why something wasn't saved, in words for the person who tried. */
export type Refusal = {
  message: string;
  /** "retry" when trying again can help, "reload" when the page shows something that is no longer so. */
  next: "retry" | "reload" | "stop";
  /** What it was about was deleted meanwhile. */
  isGone?: boolean;
  /** Nobody knows whether it happened. */
  isUncertain?: boolean;
  /** An earlier try with this form was saved after all, as this issue if it made one. The next try is a new one. */
  firstTry?: { issueKey: string | null };
  /** The values that were refused, by the tracker's own names. */
  fields: string[];
};

const refuse = (message: string, next: Refusal["next"] = "stop", fields: string[] = []): Refusal => ({
  message,
  next,
  fields,
});

/** For when the answer got lost. Everything can be sent again: a form has its request key, and an edit its version. */
export const UNCERTAIN: Refusal = {
  ...refuse(
    "There was no clear answer, so this may or may not have happened. Nothing you wrote is lost. Try again in a moment: it won’t be done twice.",
    "retry",
  ),
  isUncertain: true,
};

/** The person's own access, asked for again with every change. */
export const NOT_NOW = {
  "signed-out": refuse(
    "Your sign-in ended, so nothing was saved. Nothing you wrote is lost. Sign in again in a new tab, then save.",
    "retry",
  ),
  "no-access": refuse("Your account can’t use the issue tracker any more, so nothing was saved."),
  down: refuse(
    "The dashboard couldn’t check your access, so nothing was saved. Nothing you wrote is lost. Try again in a moment.",
    "retry",
  ),
};

/** For when saving gave no answer, by whyNoAnswer(). */
export const NO_ANSWER = {
  "signed-out": NOT_NOW["signed-out"],
  "new-version": refuse(
    "The dashboard was updated after you opened this page, so nothing was saved. Nothing you wrote is lost. Reload the page, then save again.",
    "reload",
  ),
  unknown: UNCERTAIN,
};

/** Only an agent gets these, and it reads the WorkError's own words. */
const AGENT_STOPPED = refuse("This agent can’t use the issue tracker any more, so nothing was saved.");

/** Someone changed a form after a try that seemed to fail, and sent it again. */
const savedBefore = (made: WorkError["made"]): Refusal => ({
  ...(made && !made.commentId
    ? refuse(
        `Your first try did make an issue, ${made.issueKey}, without what you changed since. Add that there, or press Create Issue again to make another one.`,
      )
    : refuse(
        "Your first try did add the comment, without what you changed since. Edit it there, or press Add Comment again to add this as another one.",
        "reload",
      )),
  firstTry: { issueKey: made && !made.commentId ? made.issueKey : null },
});

const refusals: Record<Exclude<WorkErrorCode, "INVALID_INPUT" | "SAVED_BEFORE">, Refusal> = {
  ALREADY_CONNECTED: {
    ...refuse(
      "Your first try did connect an agent, and its key can’t be shown any more. Revoke that one on the Agents page, then press Connect Agent again.",
    ),
    firstTry: { issueKey: null },
  },
  ALREADY_DONE: refuse("This was saved already.", "reload"),
  CHANGED_SINCE: refuse(
    "This was changed after you opened it, so nothing was saved. Reload to see what it says now.",
    "reload",
  ),
  KEY_EXPIRED: AGENT_STOPPED,
  KEY_REVOKED: AGENT_STOPPED,
  KEY_UNKNOWN: AGENT_STOPPED,
  NOT_CONFIRMED: AGENT_STOPPED,
  NOT_FOUND: { ...refuse("It isn’t there any more, so nothing was saved.", "reload"), isGone: true },
  NOT_YOURS: refuse("Only the person who wrote a comment can change or delete it."),
  NO_ACCESS: NOT_NOW["no-access"],
  OPEN_SUB_ISSUES: refuse("It still has open sub-issues. Close those first, then close this one."),
  PARENT_CLOSED: refuse("The issue it is part of is closed. Reopen that one first, or take this issue out of it."),
  PEOPLE_ONLY: refuse("Only a person can do this."),
  READ_ONLY: refuse("You can read issues but not change them."),
  NOT_CONFIGURED: refuse("The issue tracker isn’t set up here, so nothing was saved."),
  WOULD_LOOP: refuse(
    "These issues would wait for each other, so none could ever be finished. Choose another parent or blocker.",
    "stop",
    ["parentKey", "blockedByKeys"],
  ),
  SIMILAR_ISSUES: refuse("Open issues with a similar title exist, so nothing was saved."),
  TOO_MANY_CHANGES: AGENT_STOPPED,
  UNAVAILABLE: UNCERTAIN,
};

/** The tracker's refusal in words that say what to do now. */
export const describeRefusal = ({
  code,
  fields,
  made,
}: Pick<WorkError, "code" | "fields"> & Partial<Pick<WorkError, "made">>): Refusal => {
  if (code === "SAVED_BEFORE") return savedBefore(made);
  return code === "INVALID_INPUT"
    ? refuse("Something here can’t be saved. Look for the note under a field, then try again.", "stop", fields)
    : refusals[code];
};

/** What stands over a refusal. People read this first, so it never says that something failed when nobody knows. */
export const titleFor = (refusal: Refusal, done: "Added" | "Connected" | "Created" | "Saved") => {
  if (refusal.isUncertain) return `Not Sure It Was ${done}`;
  return refusal.firstTry ? `${done} Already` : `Not ${done}`;
};

const fieldHelp: Record<string, string> = {
  title: "Write a title of 1 to 200 characters.",
  description: "Make it shorter. At most 50,000 characters fit.",
  label: "Say where it runs, in 1 to 60 characters.",
  body: "Write something, in at most 20,000 characters.",
  typeId: "This type is no longer on the list. Choose another.",
  areaId: "Choose an area from the list.",
  projectId: "This project is no longer on the list. Choose another.",
  assigneeId: "This person can’t be given issues any more. Choose someone else.",
  labelIds: "One of these labels is no longer on the list. Take it away.",
  parentKey: "Write the key of an issue that exists, such as EV-412.",
  blockedByKeys: "Write the keys of up to 50 issues that exist, such as EV-412, EV-413.",
};

/** What to write under a field, when it is one of those that were refused. */
export const helpFor = (refusal: Refusal | null, field: string) =>
  refusal?.fields.includes(field) ? fieldHelp[field] : undefined;
