import type { UserLimitsResponseDto, UserResponseDto } from "../../lib/api/generated/types.gen";
import { buildEvent, buildInvitePreview, buildParticipant, buildPhoto } from "../../features/events/testing/fixtures";

// Made-up people, events and photos. The types are the API's, so a contract change shows up here.

/** Every preview starts at this moment. */
export const NOW = Date.parse("2026-09-24T15:00:00-04:00");
const CREATED = "2026-09-01T12:00:00.000Z";

export const person = (overrides: Partial<UserResponseDto> = {}): UserResponseDto => ({
  id: "user-1",
  isOnboarded: true,
  suspendedAt: null,
  createdAt: CREATED,
  updatedAt: CREATED,
  details: {
    username: "ada",
    name: "Ada Lovelace",
    avatarUrl: null,
    usernameChangeAvailableAt: null,
    createdAt: CREATED,
    updatedAt: CREATED,
  },
  ...overrides,
});

/** Signed in for the first time: the app asks for a name and the terms. */
export const newPerson = () => person({ isOnboarded: false, details: null });

export const world = () => ({
  me: person(),
  limits: {
    plan: "FREE",
    limits: { activeEvents: 3 },
    usage: { activeEvents: 1 },
    nextClosingEvent: null,
    newEvent: {
      plan: "FREE",
      galleryWindowOptions: [3, 7, 14, 30],
      defaultGalleryWindowDays: 14,
      latestDate: "2027-09-24",
    },
  } as UserLimitsResponseDto,
  events: [
    buildEvent({ coverUrl: "/photos/2.svg", photoCount: 24, usage: { members: 4, storageBytes: "88080384" } }),
    buildEvent({
      id: "event-2",
      title: "Cabin weekend",
      description: "Two nights by the lake",
      creatorId: "user-2",
      accessLevel: "PARTICIPANT",
      coverUrl: "/photos/5.svg",
      photoCount: 41,
      usage: { members: 8, storageBytes: "88080384" },
      invites: [],
      invitationUrl: null,
    }),
  ],
  people: [
    buildParticipant({ photoCount: 9 }),
    buildParticipant({
      userId: "user-2",
      username: "theo",
      name: "Theo Park",
      accessLevel: "PARTICIPANT",
      photoCount: 8,
    }),
    buildParticipant({
      userId: "user-3",
      username: "ines",
      name: "Ines Duarte",
      accessLevel: "PARTICIPANT",
      photoCount: 7,
    }),
    buildParticipant({ userId: "user-4", username: "omar", name: "Omar Reed", accessLevel: "VIEWER" }),
  ],
  photos: Array.from({ length: 24 }, (_, i) =>
    buildPhoto({
      id: `photo-${i + 1}`,
      addedById: `user-${(i % 3) + 1}`,
      url: `/photos/${i}.svg`,
      thumbnailUrl: `/photos/${i}.svg`,
      displayUrl: null,
      createdAt: new Date(NOW - (i + 1) * 4 * 3_600_000).toISOString(),
    }),
  ),
  invite: buildInvitePreview(),
});

export type World = ReturnType<typeof world>;

const PALETTES = [
  ["#2b1a3d", "#c2547a", "#f3b27a"],
  ["#0f2a3a", "#2f7f8c", "#e8cf9a"],
  ["#3a1512", "#c8502f", "#f6c56b"],
  ["#14213d", "#5065a8", "#e7a6b8"],
  ["#1d2b1f", "#5f8a55", "#f0dca0"],
  ["#2a1020", "#8c3560", "#f29b8b"],
];

/** A phone's portrait and landscape, and a screenshot. */
const SHAPES = [
  [900, 1200],
  [1200, 800],
  [900, 1950],
] as const;

/** A made-up photo: soft light in one of a few palettes and shapes, always the same for the same number. */
export const drawPhoto = (n: number) => {
  const [width, height] = SHAPES[n % 7 === 6 ? 2 : n % 2];
  const [dark, middle, light] = PALETTES[n % PALETTES.length];
  const pick = (k: number) => (Math.sin((n + 1) * 91.7 + k * 37.3) + 1) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="g" gradientTransform="rotate(${Math.round(pick(1) * 90)})">
<stop offset="0" stop-color="${dark}"/><stop offset=".6" stop-color="${middle}"/><stop offset="1" stop-color="${light}"/>
</linearGradient><radialGradient id="l">
<stop offset="0" stop-color="${light}" stop-opacity=".9"/><stop offset="1" stop-color="${light}" stop-opacity="0"/>
</radialGradient></defs>
<rect width="${width}" height="${height}" fill="url(#g)"/>
<circle cx="${pick(2) * width}" cy="${pick(3) * height}" r="400" fill="url(#l)"/></svg>`;
};
