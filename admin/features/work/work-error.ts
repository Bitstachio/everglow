/** What can go wrong in the tracker, in words a person or an agent can act on. */
const MESSAGES = {
  ALREADY_CONNECTED: "This was connected before, and its key is shown only once.",
  ALREADY_DONE: "This agent did exactly this less than an hour ago, so it wasn't done again.",
  CHANGED_SINCE: "This was changed after you opened it. Read it again, then save your change.",
  INVALID_INPUT: "Some of the values aren't allowed.",
  KEY_EXPIRED: "This agent's key has expired. Make a new one on the Agents page.",
  KEY_REVOKED: "This agent was revoked. Make a new key on the Agents page if it should come back.",
  KEY_UNKNOWN: "There is no agent with this key. Make one on the Agents page.",
  NOT_CONFIRMED: "The person this agent acts for has to open the issue tracker once.",
  NOT_FOUND: "There is no such issue or comment.",
  NOT_YOURS: "Only the person who wrote a comment can change or delete it.",
  NO_ACCESS: "This person can't use the issue tracker.",
  OPEN_SUB_ISSUES: "This issue can't close until all of its sub-issues are closed.",
  PARENT_CLOSED: "The parent issue is closed. Open it again first.",
  PEOPLE_ONLY: "Only a person can do this, not an agent.",
  READ_ONLY: "This agent may read issues but not change them.",
  SAVED_BEFORE: "An earlier try with this key was saved, and it said something else.",
  TOO_MANY_CHANGES: "This agent has made as many changes as it may in an hour.",
  NOT_CONFIGURED: "The issue tracker isn't set up here.",
  SIMILAR_ISSUES: "Open issues with a similar title exist. Look at them before making another.",
  WOULD_LOOP: "These issues would wait for each other, so none of them could ever be finished.",
  UNAVAILABLE: "The issue tracker can't be reached right now. Try again in a moment.",
};

export type WorkErrorCode = keyof typeof MESSAGES;

type WorkErrorOptions = ErrorOptions & {
  /** The names of the values that were refused, never the values. */
  fields?: string[];
  /** With ALREADY_DONE and SAVED_BEFORE: what the first one made. */
  made?: { issueKey: string; commentId: string | null };
  /** With SIMILAR_ISSUES: their keys. */
  similar?: string[];
  /** With TOO_MANY_CHANGES: when the next change can be made. */
  retryAt?: Date;
};

/** A refusal or a failure of the tracker. It may reach the server log, so it never holds what someone wrote. */
export class WorkError extends Error {
  readonly code: WorkErrorCode;
  readonly fields: string[];
  readonly made: WorkErrorOptions["made"];
  readonly similar: string[];
  readonly retryAt: WorkErrorOptions["retryAt"];

  constructor(code: WorkErrorCode, { fields = [], made, similar = [], retryAt, ...options }: WorkErrorOptions = {}) {
    super(fields.length ? `${MESSAGES[code]} (${fields.join(", ")})` : MESSAGES[code], options);
    this.name = "WorkError";
    this.code = code;
    this.fields = fields;
    this.made = made;
    this.similar = similar;
    this.retryAt = retryAt;
  }
}
