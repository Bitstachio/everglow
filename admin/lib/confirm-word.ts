const MOST_LETTERS = 40;

/** Only letters and digits, without case and accents: "Petra’s  30th" and "petras 30TH" are the same. */
const bare = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();

export const isSameWord = (typed: string, word: string) => bare(typed) === bare(word);

/**
 * What to type before something is gone for good: the name of what it is about, or the action itself when that name is
 * missing, long, or has nothing a keyboard here can type.
 */
export const confirmWord = (name: string | null | undefined, action: string) =>
  name && name.length <= MOST_LETTERS && /^[\p{Script=Latin}\d]+$/u.test(bare(name)) ? name : action;
