import type { AccessLevel } from "../types";

/** The `event` namespace key that names each role, as in "Organizer". */
export const ROLE_KEY = {
  ORGANIZER: "people.organizer",
  PARTICIPANT: "people.participant",
  VIEWER: "people.viewer",
} as const satisfies Record<AccessLevel, string>;
