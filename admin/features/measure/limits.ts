import type { Plans } from "@/features/measure/api";

/**
 * The refusals of all limits together, or null as soon as one isn't known. They are only the requests that reached the
 * API: the app often stops people before that, and not equally often for each limit. So never rank the limits by them.
 */
export const allRefusals = ({ activeEvents, eventMembers, eventStorage }: Plans["refusals"]) => {
  const add = (values: (number | null)[]) =>
    values.every((value) => value !== null) ? values.reduce((sum, value) => sum + value, 0) : null;
  const three = [activeEvents, eventMembers, eventStorage];
  return { value: add(three.map(({ value }) => value)), previous: add(three.map(({ previous }) => previous)) };
};
