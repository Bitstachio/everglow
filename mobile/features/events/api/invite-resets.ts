import { useIsMutating, type MutationCache, type QueryClient } from "@tanstack/react-query";
import type { EventResponseDto, AccessLevel } from "@/lib/api/generated";

export const resetInviteKey = (eventId: string) => ["events", eventId, "resetInvite"];

type ResetFilters = NonNullable<Parameters<MutationCache["findAll"]>[0]>;

/** Resets of this invite that are on their way: until they are over, its code may be dead already. */
const resetsOf = (eventId: string, accessLevel: AccessLevel): ResetFilters => ({
  mutationKey: resetInviteKey(eventId),
  status: "pending",
  predicate: ({ state }) => state.variables === accessLevel,
});

export const useIsResettingInvite = (eventId: string, accessLevel: AccessLevel) =>
  useIsMutating(resetsOf(eventId, accessLevel)) > 0;

/** Events as the API just listed them, without the codes that are being reset: the list is kept for a restart. */
export const withoutResettingInvites = (queryClient: QueryClient, events: EventResponseDto[]) =>
  events.map((event) => ({
    ...event,
    invites: event.invites.filter(({ accessLevel }) => queryClient.isMutating(resetsOf(event.id, accessLevel)) === 0),
  }));
