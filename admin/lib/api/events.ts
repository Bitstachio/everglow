import "server-only";
import { z } from "zod";
import { apiGet } from "@/lib/api/client";
import type {
  EventLookupControllerListMembersData as ListEventMembers,
  EventLookupControllerOpenData as GetEvent,
  EventLookupControllerSearchData as SearchEvents,
} from "@/lib/api/generated";
import {
  zAccessLevel,
  zEventDetailResponseDto,
  zEventListItemDto,
  zEventListResponseDto,
  zEventLossDto,
  zEventMemberDto,
  zEventMemberListResponseDto,
  zEventPlan,
  zEventStatus,
  zGalleryState,
} from "@/lib/api/generated/zod.gen";
import { orUnknown } from "@/lib/api/or-unknown";
import { apiPath } from "@/lib/api/path";

/** Everglow will add to these. One new word must not shut a page. */
const growing = {
  status: orUnknown(zEventStatus),
  galleryState: orUnknown(zGalleryState),
  plan: orUnknown(zEventPlan),
};

const eventPageSchema = zEventListResponseDto.extend({ items: z.array(zEventListItemDto.extend(growing)) });

const memberSchema = zEventMemberDto.extend({ accessLevel: orUnknown(zAccessLevel) });
const memberPageSchema = zEventMemberListResponseDto.extend({ items: z.array(memberSchema) });
const eventSchema = zEventDetailResponseDto.extend({
  ...growing,
  organizers: z.array(memberSchema),
  members: memberPageSchema,
});

export type EventPage = z.infer<typeof eventPageSchema>;
export type EventListItem = EventPage["items"][number];
export type EventFilters = NonNullable<SearchEvents["query"]>;
export type EventDetail = z.infer<typeof eventSchema>;
/** What a decision deletes for good soon after it, because nothing else keeps it. */
export type EventLoss = z.infer<typeof zEventLossDto>;
/** An event that the person looking may decide about. */
export type DecidableEvent = EventDetail & {
  lossIfRestored: EventLoss;
  lossIfReviewEnds: EventLoss;
  lossIfSuspended: EventLoss;
};
export type EventMemberPage = z.infer<typeof memberPageSchema>;

/** Whether the person looking may change it. Nobody decides their own case. */
export const isDecidable = (event: EventDetail): event is DecidableEvent =>
  event.lossIfRestored !== null && event.lossIfReviewEnds !== null && event.lossIfSuspended !== null;

/** One page of events, the newest first. Every call is logged as this person looking at the events on it. */
export const listEvents = (query: EventFilters): Promise<EventPage> =>
  apiGet(apiPath<SearchEvents>({ url: "/api/v2/admin/events", query }), eventPageSchema);

/** One event with the first page of its members. Every call is logged as this person opening it. */
export const getEvent = (eventId: string): Promise<EventDetail> =>
  apiGet(apiPath<GetEvent>({ url: "/api/v2/admin/events/{eventId}", path: { eventId } }), eventSchema);

/** One page of an event's members, the first joined first. Logged too. */
export const listEventMembers = (eventId: string, cursor: string | null): Promise<EventMemberPage> =>
  apiGet(
    apiPath<ListEventMembers>({
      url: "/api/v2/admin/events/{eventId}/members",
      path: { eventId },
      query: { cursor: cursor ?? undefined },
    }),
    memberPageSchema,
  );
