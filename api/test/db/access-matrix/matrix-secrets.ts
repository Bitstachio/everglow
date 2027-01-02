import { Caller, EventState, SUB_PREFIX, World } from "./matrix-world";

type Cell = { key: string; state: EventState; caller: Caller };

export type Restricted = {
  what: string;
  /** Text that gives it away anywhere in an answer's data. */
  value: (world: World) => string;
  callers: Caller[];
  /** Settles the cells where `callers` alone is wrong: true may, false may not, undefined leaves it to `callers`. */
  inCell?: (cell: Cell) => boolean | undefined;
};

const ORGANIZERS: Caller[] = ["organizer", "lastOrganizer"];
const PARTICIPANTS: Caller[] = ["participant", "blockedMember", "reporter", "reported", "uploader"];
const JOINED: Caller[] = ["stranger", "moderator"];

/** A join answers with the event, as its new member sees it. */
const joinedJustNow = ({ key, caller }: Cell) => (key === "POST /events/join" && JOINED.includes(caller)) || undefined;
const isClosed = ({ state }: Cell) => state === "closed" || state === "deactivated";
const unlessSuspended = (cell: Cell) => (cell.state === "suspended" ? false : joinedJustNow(cell));

/** What an answer may carry to some callers only. The suite looks for each in every answer of the matrix. */
export const RESTRICTED: Restricted[] = [
  {
    what: "the participant link",
    value: (world) => world.participantToken,
    callers: [...ORGANIZERS, ...PARTICIPANTS],
    // A preview repeats the link it was asked about. Nobody can join a closed event, so it has no link to share.
    inCell: (cell) =>
      cell.key === "GET /events/invites/:token/preview" || (isClosed(cell) ? false : joinedJustNow(cell)),
  },
  { what: "the viewer link", value: (world) => world.viewerToken, callers: ORGANIZERS },
  {
    what: "the event's description",
    value: () => "Bring a dish",
    callers: [...ORGANIZERS, ...PARTICIPANTS, "viewer"],
    // The public invite page shows it to anyone with the link; nothing else of the event.
    inCell: (cell) => (cell.key === "GET /events/invites/:token/public" ? true : unlessSuspended(cell)),
  },
  {
    // Hidden from the member who reported the event.
    what: "the cover",
    value: (world) => `/get/event-covers/${world.eventId}`,
    callers: [...ORGANIZERS, "viewer", ...PARTICIPANTS.filter((caller) => caller !== "reporter")],
    inCell: unlessSuspended,
  },
  {
    what: "the photo's link",
    value: (world) => `/get/photos/${world.eventId}/${world.photoId}`,
    callers: [...ORGANIZERS, "viewer", "participant", "reported", "uploader"],
    inCell: ({ state }) => (["closed", "deactivated", "suspended"].includes(state) ? false : undefined),
  },
  {
    what: "a photo they can't see",
    value: (world) => world.photoId,
    callers: [...ORGANIZERS, "viewer", "participant", "reported", "uploader"],
  },
  {
    // Everyone in the event sees the reporter in the roster; no answer about a report names them.
    what: "who filed a report",
    value: (world) => world.ids.reporter,
    callers: ["dashboardModerator", "dashboardAdmin", "dashboardLeavingApp"],
    inCell: ({ key }) => !/\/reports/.test(key) || undefined,
  },
  {
    what: "a sign-in id",
    value: () => SUB_PREFIX,
    callers: [],
  },
];

export const mayReceive = (secret: Restricted, cell: Cell): boolean =>
  secret.inCell?.(cell) ?? secret.callers.includes(cell.caller);
