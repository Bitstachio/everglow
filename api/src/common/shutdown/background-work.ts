/**
 * Work that no request waits for: scheduled jobs and notification sends. When
 * the API is asked to stop, what this work uses (the database, S3) closes only
 * once it has ended, so it is finished rather than cut half way.
 */
const inProgress = new Set<Promise<unknown>>();

/** Makes a stopping API wait for `work`. Returns it unchanged, errors included. */
export const trackBackgroundWork = <T>(work: Promise<T>): Promise<T> => {
  inProgress.add(work);
  const forget = () => inProgress.delete(work);
  work.then(forget, forget);
  return work;
};

/** Resolves when no background work is in progress, including work that started meanwhile. Never rejects. */
export const backgroundWorkDone = async (): Promise<void> => {
  while (inProgress.size > 0) await Promise.allSettled(inProgress);
};
