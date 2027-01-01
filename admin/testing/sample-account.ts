import type { Account, AccountListItem } from "@/lib/api/accounts";

/** A made-up account for tests: in four events, reported three times, and active. */
export const sampleAccount = (changes: Partial<AccountListItem> = {}): AccountListItem => ({
  id: "a0000000-0000-4000-8000-000000000001",
  name: "Petra Lund",
  username: "petra.lund",
  createdAt: "2026-03-08T15:00:00.000Z",
  suspendedAt: null,
  deletionStartedAt: null,
  eventCount: 4,
  reportsReceivedCount: 3,
  ...changes,
});

/** The same person, opened: one of four reports is still open, and two people blocked them. */
export const sampleOpenAccount = (changes: Partial<Account> = {}): Account => ({
  id: "a0000000-0000-4000-8000-000000000001",
  name: "Petra Lund",
  username: "petra.lund",
  createdAt: "2026-03-08T15:00:00.000Z",
  suspendedAt: null,
  deletionStartedAt: null,
  eventCount: 2,
  termsAcceptedAt: "2026-03-08T15:02:00.000Z",
  pictureVersion: "5f0c",
  reportsReceived: { total: 4, open: 1, upheld: 1, dismissed: 1 },
  reportsFiled: { total: 1, open: 0, upheld: 0, dismissed: 1 },
  blocksMade: 1,
  blocksReceived: 2,
  eventBanCount: 0,
  eventBans: [],
  events: {
    items: [
      {
        eventId: "e0000000-0000-4000-8000-000000000001",
        title: "Lake weekend",
        status: "ACTIVE",
        galleryState: "OPEN",
        accessLevel: "ORGANIZER",
        joinedAt: "2026-12-12T15:00:00.000Z",
      },
      {
        eventId: "e0000000-0000-4000-8000-000000000002",
        title: "Free giveaway",
        status: "UNDER_REVIEW",
        galleryState: "OPEN",
        accessLevel: "VIEWER",
        joinedAt: "2026-12-05T15:00:00.000Z",
      },
    ],
    nextCursor: null,
  },
  ...changes,
});
