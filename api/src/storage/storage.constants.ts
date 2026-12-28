// One UUID path segment of an S3 key, for the patterns that recognise keys the
// API minted. Matched case-insensitively by its users.
export const S3_KEY_UUID_SEGMENT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// The orphan reconciler deletes at most this many objects per run, across all
// registered prefixes. It bounds the blast radius of a bad run more than the
// work: every prefix is walked end to end regardless, and whatever is left
// waits for the next run. Too many orphans stop the run instead (below).
export const DEFAULT_ORPHAN_RECONCILER_BATCH_SIZE = 100;

// Objects younger than this are never considered orphans, so an upload that
// finished moments ago is safe even if its row is somehow not visible yet.
// Matches the stale-PENDING photo cleanup age.
export const DEFAULT_ORPHAN_RECONCILER_MIN_OBJECT_AGE_HOURS = 24;

// The reconciler keeps a kind of file (photos with their copies, covers, avatars)
// when more than this share of it has no row; for photos it deletes nothing at all. Real orphans
// are the rare delete or upload that went wrong, far below it. A database
// restored to yesterday's copy misses a day of uploads, about 3% of a bucket
// that holds a month of them. A copy a few hours old stays below it.
export const DEFAULT_ORPHAN_RECONCILER_MAX_SHARE_PERCENT = 1;

// The share that switches the stop off, to clear real orphans after a large
// delete that S3 refused.
export const ORPHAN_RECONCILER_STOP_OFF_PERCENT = 100;

// Up to this many of a kind are fine above that share: about seven photos, each
// with a thumbnail and a display copy.
export const ORPHAN_RECONCILER_ALWAYS_ALLOWED = 20;

// Half of a kind or more is never fine above this many, so that a lone left-over
// avatar doesn't stop every run, and a lost table of small numbers still does.
export const ORPHAN_RECONCILER_ALWAYS_ALLOWED_OF_HALF = 5;

// How many keys the alert about kept orphans names.
export const ORPHAN_RECONCILER_KEPT_SAMPLE_SIZE = 10;

export const ORPHAN_SOURCE_ERRORS = {
  INVALID_PREFIX: (prefix: string) => `Orphan source prefix "${prefix}" must be non-empty and end with "/"`,
  OVERLAPPING_PREFIX: (prefix: string, existing: string) =>
    `Orphan source prefix "${prefix}" overlaps the already registered prefix "${existing}"`,
};
