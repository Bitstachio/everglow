import { WorkError } from "@/features/work/work-error";

/** One team, one prefix. The database keeps only the number. */
const PREFIX = "EV";

/** The largest number Postgres can hold in the column. A longer one can't be an issue. */
const MAX_NUMBER = 2 ** 31 - 1;

export const formatIssueKey = (number: number) => `${PREFIX}-${number}`;

/** The number in "EV-412", or null when the text isn't a key. */
export const readIssueKey = (text: string): number | null => {
  const digits = new RegExp(`^${PREFIX}-([1-9]\\d{0,9})$`, "i").exec(text.trim())?.[1];
  return digits && Number(digits) <= MAX_NUMBER ? Number(digits) : null;
};

/** A key in a text. "ev-412" and "EV-412-save" are parts of branch names, not mentions. */
export const KEY_IN_TEXT = new RegExp(`(?<![\\w-])${PREFIX}-\\d+(?![\\w-])`, "g");

/** The numbers of the keys in a text. */
export const findIssueNumbers = (text: string): number[] => {
  const keys = text.match(KEY_IN_TEXT) ?? [];
  return [...new Set(keys.map(readIssueKey).filter((number) => number !== null))];
};

/** For a key someone asked for: one that can't be right is an issue that isn't there. */
export const requireIssueNumber = (key: string): number => {
  const number = readIssueKey(key);
  if (number === null) throw new WorkError("NOT_FOUND");
  return number;
};
