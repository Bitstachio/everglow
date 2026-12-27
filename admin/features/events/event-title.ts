export const MOST_TITLE_LETTERS = 100;

// Everglow's own rules for a title, so that the dialog can say what is wrong before anything is sent.
const HIDDEN = /[\p{Cc}\u202d\u202e]/u;
const SEEN = /[^\p{Cc}\p{Cf}\p{Z}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u;

/** What is wrong with a new title, or null. */
export const titleProblem = (title: string, current: string) => {
  if (!SEEN.test(title)) return "Type a new title first.";
  if (title.length > MOST_TITLE_LETTERS) return `Use up to ${MOST_TITLE_LETTERS} characters.`;
  if (HIDDEN.test(title)) return "The title has characters that nobody can see. Type it instead of pasting it.";
  return title === current ? "That is the title it has now." : null;
};
