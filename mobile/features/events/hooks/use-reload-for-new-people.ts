import { useEffect, useRef } from "react";
import type { useEventParticipantsQuery } from "../api/queries";

/**
 * Loads an event's people again when one of `userIds` isn't among them: they may have joined after the list was
 * loaded. Once for each id, as someone who left stays out of the list however often it is loaded.
 */
export const useReloadForNewPeople = (
  { data: people, refetch }: Pick<ReturnType<typeof useEventParticipantsQuery>, "data" | "refetch">,
  userIds: (string | null | undefined)[],
) => {
  const lookedUp = useRef(new Set<string>());
  useEffect(() => {
    if (!people) return;
    const known = new Set(people.map((person) => person.userId));
    const strangers = userIds.filter((id): id is string => !!id && !known.has(id) && !lookedUp.current.has(id));
    if (strangers.length === 0) return;
    strangers.forEach((id) => lookedUp.current.add(id));
    void refetch();
  }, [people, userIds, refetch]);
};
