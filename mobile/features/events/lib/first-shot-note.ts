/**
 * Pick one empty-event note for an event. Stable for the same id so reopening
 * the same empty event does not reshuffle the line.
 */
export const pickFirstShotNote = (notes: readonly string[], eventId: string): string | undefined => {
  if (notes.length === 0) return undefined;
  // FNV-1a over the event id → index into the list.
  let hash = 2166136261;
  for (let i = 0; i < eventId.length; i++) {
    hash ^= eventId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return notes[(hash >>> 0) % notes.length];
};
