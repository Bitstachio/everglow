export type Suggestion = {
  /** What is written after the @. */
  handle: string;
  name: string;
};

const MOST = 6;

/** What is being typed after an @ right before the cursor, or null when it isn't a name. */
const typedHandle = (before: string) => /(?:^|[^\w.@/-])@([a-z0-9._-]{0,40})$/i.exec(before)?.[1] ?? null;

/** Who someone may mean, best first: a handle or a name that starts with what they typed. */
export const suggestPeople = (people: Suggestion[], text: string, cursor: number) => {
  const typed = typedHandle(text.slice(0, cursor))?.toLowerCase();
  if (typed === undefined) return null;
  const starts = (value: string) => value.toLowerCase().startsWith(typed);
  const matches = people.filter(({ handle, name }) => starts(handle) || name.split(" ").some(starts)).slice(0, MOST);
  return matches.length ? { matches, from: cursor - typed.length } : null;
};
