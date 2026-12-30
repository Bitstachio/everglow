import { z } from "zod";

/** Matches API `USERNAME_PATTERN` and mobile edit-form rules. */
export const USERNAME_PATTERN = /^[a-z0-9._]+$/;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

export const USERNAME_FORMAT_MESSAGE = "Use lowercase letters, numbers, periods, or underscores";

export type UsernameAvailabilityReason = "INVALID_FORMAT" | "TAKEN" | "RESERVED";

export type UsernameAvailabilityStatus = "idle" | "checking" | "available" | "unavailable" | "paused";

export type UsernameAvailabilityState = {
  status: UsernameAvailabilityStatus;
  username: string;
  reason: UsernameAvailabilityReason | null;
  message: string | null;
  /** True when the candidate may be submitted (own username or API said available). */
  canSubmit: boolean;
  /** Free alternatives from the API when the candidate is taken or reserved, best first. */
  suggestions: string[];
  /** Asks again. Only when the check itself failed, such as without a connection. */
  retry?: () => void;
};

/** Trim and lowercase. Does not validate format. */
export const normalizeUsername = (raw: string): string => raw.trim().toLowerCase();

/** "Maya Chen" as a username, "mayachen". Empty when too little of the name is left, such as in another alphabet. */
export const usernameFromName = (name: string): string => {
  const username = name
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, USERNAME_MAX_LENGTH);
  return username.length < USERNAME_MIN_LENGTH ? "" : username;
};

export const isUsernameFormatValid = (username: string): boolean =>
  username.length >= USERNAME_MIN_LENGTH && username.length <= USERNAME_MAX_LENGTH && USERNAME_PATTERN.test(username);

export const usernameAvailabilityMessage = (reason: UsernameAvailabilityReason | null | undefined): string | null => {
  switch (reason) {
    case "INVALID_FORMAT":
      return USERNAME_FORMAT_MESSAGE;
    case "TAKEN":
      return "This username is taken";
    case "RESERVED":
      return "This username is reserved";
    default:
      return null;
  }
};

export const usernameSchema = z
  .string()
  .trim()
  .min(USERNAME_MIN_LENGTH, `Username must be at least ${USERNAME_MIN_LENGTH} characters`)
  .max(USERNAME_MAX_LENGTH, `Username must be ${USERNAME_MAX_LENGTH} characters or fewer`)
  .regex(USERNAME_PATTERN, USERNAME_FORMAT_MESSAGE);

export const editUsernameSchema = z.object({
  username: usernameSchema,
});

export type EditUsernameValues = z.infer<typeof editUsernameSchema>;

export type UsernameRuleBreak =
  | { kind: "characters"; spaces: boolean; characters: string[] }
  | { kind: "tooShort" }
  | { kind: "tooLong" };

/**
 * What a typed username breaks, worked out before the server is asked, or
 * null when it follows the rule. Characters are listed once each, in the
 * order they were typed. A space around the name is none: a keyboard adds one
 * after a suggestion, and the name is saved without it.
 */
export const usernameRuleBreak = (raw: string): UsernameRuleBreak | null => {
  const typed = raw.trim();
  if (!typed) return null;
  const spaces = /\s/.test(typed);
  const characters = [...new Set(typed.replace(/[a-z0-9._\s]/g, ""))];
  if (spaces || characters.length > 0) return { kind: "characters", spaces, characters };
  if (typed.length < USERNAME_MIN_LENGTH) return { kind: "tooShort" };
  if (typed.length > USERNAME_MAX_LENGTH) return { kind: "tooLong" };
  return null;
};

/** What a username field says about the name typed in it. */
export type UsernameView =
  | { kind: "idle" }
  | { kind: "rule" }
  | { kind: "checking" }
  | { kind: "available" }
  | { kind: "taken"; suggestions: string[] }
  /** The check itself failed. */
  | { kind: "checkFailed"; onRetry: () => void }
  | { kind: "notAllowed"; message: string }
  /** Still being typed: what it needs, said calmly. */
  | { kind: "hint"; message: string }
  /** Something is wrong, said in pencil. */
  | { kind: "notice"; message: string };
