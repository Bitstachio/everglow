import "server-only";

/** The agents share five database connections with the people, so one of them never uses more than this. */
const AT_ONCE = 2;

/** Each one that waits still takes up memory. No tool we know of asks for this many things at once. */
export const MOST_WAITING = 10;

type Line = { running: number; waiting: (() => void)[] };
const lines = new Map<string, Line>();

/**
 * Does the work as soon as fewer than two others with this id are being done on this server. The rest wait
 * in line. Null, without doing it, when the line is full.
 */
export const takeTurn = async <T>(id: string, work: () => Promise<T>): Promise<T | null> => {
  const line = lines.get(id) ?? { running: 0, waiting: [] };
  lines.set(id, line);
  if (line.running < AT_ONCE) line.running++;
  else if (line.waiting.length >= MOST_WAITING) return null;
  else await new Promise<void>((resolve) => line.waiting.push(resolve));

  try {
    return await work();
  } finally {
    const next = line.waiting.shift();
    // Whoever is next takes this place over, so the number stays the same.
    if (next) next();
    else if (--line.running === 0) lines.delete(id);
  }
};
