import type { DecidableEvent, EventListItem } from "@/lib/api/events";

/** A made-up event for tests: open, nearly full, and run by Annika. */
export const sampleEvent = (changes: Partial<EventListItem> = {}): EventListItem => ({
  id: "e0000000-0000-4000-8000-000000000001",
  title: "Lake weekend",
  createdAt: "2026-12-11T15:00:00.000Z",
  status: "ACTIVE",
  underReviewAt: null,
  suspendedAt: null,
  galleryState: "OPEN",
  galleryOpensAt: "2026-12-12T05:00:00.000Z",
  galleryClosesAt: "2026-12-26T04:59:59.999Z",
  timezone: "America/Toronto",
  plan: "FREE",
  limits: { members: 30, storageBytes: "3221225472" },
  usage: { members: 28, storageBytes: "2576980378" },
  organizer: { userId: "a0000000-0000-4000-8000-000000000002", name: "Annika Solberg", username: "annika.s" },
  openReportCount: 1,
  ...changes,
});

/** The same event, opened, with its organizer as the only member. */
export const sampleOpenEvent = (changes: Partial<DecidableEvent> = {}): DecidableEvent => {
  const annika = {
    userId: "a0000000-0000-4000-8000-000000000002",
    name: "Annika Solberg",
    username: "annika.s",
    accessLevel: "ORGANIZER" as const,
    joinedAt: "2026-12-11T15:00:00.000Z",
    suspendedAt: null,
    deletionStartedAt: null,
  };
  const { organizer: _organizer, openReportCount: _openReportCount, ...event } = sampleEvent();
  return {
    ...event,
    date: "2026-12-12",
    galleryWindowDays: 14,
    galleryClosedAt: null,
    galleryClosesAtOnceRestored: null,
    deactivatedAt: null,
    openReports: { organizers: 0, platform: 0 },
    coverVersion: "3f1c",
    newestEventReportAt: null,
    lossIfRestored: { photos: 0, event: false },
    lossIfSuspended: { photos: 0, event: false },
    lossIfReviewEnds: { photos: 0, event: false },
    organizers: [annika],
    members: { items: [annika], nextCursor: null },
    ...changes,
  };
};
