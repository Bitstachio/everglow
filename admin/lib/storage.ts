/** 1,024 at a time, as Everglow counts: the free plan's 3 GB are 3,221,225,472 bytes. */
const GB = 1024 ** 3;

const inGb = (bytes: number, round: (value: number) => number) =>
  (round((bytes / GB) * 10) / 10).toLocaleString("en-US");

/** "2.4 of 3 GB", or "2.4 GB" without a limit. Both come from the API as text, because they can be very large. */
export const formatStorage = (used: string, limit: string | null) => {
  // Rounded down, so that it never says full when there is room left.
  const amount = Number(used) > 0 && Number(used) < GB / 10 ? "Under 0.1" : inGb(Number(used), Math.floor);
  return limit === null ? `${amount} GB` : `${amount} of ${inGb(Number(limit), Math.round)} GB`;
};
