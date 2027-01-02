/** Longer names are cut, so that the sentence after one still fits on the phone. */
const MAX_CHARACTERS = 30;

/**
 * Drawn as nothing, or changing the direction of the text around them: format
 * characters, blank letters and broken emoji halves. Not the two joiners and
 * the two that pick a symbol's look: emoji and Persian words are written with them.
 */
const UNSEEN = /(?!\u200c|\u200d|\ufe0e|\ufe0f)[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cs}\p{Co}\u2800]/gu;
/** A joiner with nothing to join. */
const LOOSE_JOINER = /(?<![\p{L}\p{M}\p{Emoji}])[\u200c\u200d]|[\u200c\u200d](?![\p{L}\p{M}\p{Emoji}])/gu;
/** One that picks the look of nothing. */
const LOOSE_SELECTOR = /(?<!\p{Emoji})[\ufe0e\ufe0f]/gu;
/**
 * Everything that reads as a double quotation mark, two single ones in a row
 * included: the name stands between “ and ”, and may not seem to end before it does.
 */
const QUOTATION_MARKS = /["“”„‟«»″‶〝〞〟＂❝❞˝ʺ״⹂]|['‘’‚‛′‵＇`´]{2,}/gu;
const LINE_BREAKS_AND_SPACES = /[\p{Cc}\p{Z}]+/gu;
const SOMETHING_TO_SEE = /[^\p{M}\p{Cf}\s']/u;

const LOOSE_END = /[\s,;:·–—-]+$/u;
const LOOSE_END_OF_CUT = /[\s.,;:!?·–—-]+$/u;
/** Ends a sentence, also inside quotes or brackets. */
const ENDS_SENTENCE = /[.!?…。！？؟۔]["'”’»)\]]*$/u;
const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;

const characters = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * An event's title as a push may show it: one line of what can be seen, cut at
 * about 30 characters and never inside an emoji or an accented letter. Null
 * when nothing of it is left. Only for the message itself: never store or log it.
 */
export const eventNameForPush = (title: string): string | null => {
  const name = title
    .replace(UNSEEN, "")
    .replace(LOOSE_JOINER, "")
    .replace(LOOSE_SELECTOR, "")
    .replace(LINE_BREAKS_AND_SPACES, " ")
    .replace(QUOTATION_MARKS, "'")
    .trim()
    .replace(LOOSE_END, "");
  if (!SOMETHING_TO_SEE.test(name)) return null;
  const all = Array.from(characters.segment(name), ({ segment }) => segment);
  if (all.length <= MAX_CHARACTERS) return name;
  const start = all.slice(0, MAX_CHARACTERS - 1).join("");
  return `${start.replace(LOOSE_END_OF_CUT, "")}…`;
};

/**
 * The name in front of `sentence`, or `sentence` alone when there is no name
 * to show. It is in quotation marks, because anyone can call an event "Your
 * account will be deleted": people have to see that Everglow isn't saying it.
 * A right-to-left name keeps its direction to itself, so the English after it
 * stays in order.
 */
export const afterEventName = (name: string | null, sentence: string): string => {
  if (name === null) return sentence;
  const end = ENDS_SENTENCE.test(name) ? "" : ".";
  const shown = RIGHT_TO_LEFT.test(name) ? `\u2068${name}\u2069` : name;
  return `“${shown}${end}” ${sentence}`;
};
