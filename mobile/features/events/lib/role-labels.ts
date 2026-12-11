import type { AccessLevel } from "../types";

/** The shared key that names each role, as in "Organizer". */
export const ROLE_KEY = {
  ORGANIZER: "common:roles.organizer",
  PARTICIPANT: "common:roles.participant",
  VIEWER: "common:roles.viewer",
} as const satisfies Record<AccessLevel, string>;
