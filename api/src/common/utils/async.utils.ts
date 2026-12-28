const noop = (): void => undefined;

/**
 * Maps `items` through `fn` with at most `concurrency` calls in flight,
 * keeping the input order in the result. Rejects as soon as one call does,
 * like Promise.all; callers that must not fail catch inside `fn`.
 */
export const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, worker));
  return results;
};

/** Runs work with the same key one after the other, in the order asked for. Other keys don't wait. In this process only. */
export class Lines {
  private readonly last = new Map<string, Promise<void>>();

  async inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
    const answer = (this.last.get(key) ?? Promise.resolve()).then(work);
    // Whoever is next goes on whether or not this one worked.
    const done: Promise<void> = answer.then(noop, noop).then(() => {
      if (this.last.get(key) === done) this.last.delete(key);
    });
    this.last.set(key, done);
    return answer;
  }
}
