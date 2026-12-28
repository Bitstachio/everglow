import { NotFoundException } from "@nestjs/common";
import { AccessLevel } from "generated/prisma/client";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { inviteTokenHash } from "src/common/logging/redact-url";

export const EVENT_INVITATION_BASE_URL = process.env.EVENT_INVITATION_BASE_URL ?? "https://everglow.social/join";

/**
 * Roles that get a join link on every event. Never ORGANIZER: a link can be
 * forwarded, and an organizer can remove people and delete the event. Someone
 * becomes an organizer only when an organizer promotes a member.
 */
export const INVITE_ACCESS_LEVELS = {
  PARTICIPANT: AccessLevel.PARTICIPANT,
  VIEWER: AccessLevel.VIEWER,
} as const;

export const EVENT_INVITE_ACCESS_LEVELS = Object.values(INVITE_ACCESS_LEVELS);

export type EventInviteAccessLevel = (typeof INVITE_ACCESS_LEVELS)[keyof typeof INVITE_ACCESS_LEVELS];

export const isInviteAccessLevel = (accessLevel: AccessLevel): accessLevel is EventInviteAccessLevel =>
  (EVENT_INVITE_ACCESS_LEVELS as AccessLevel[]).includes(accessLevel);

/**
 * The token is in the query, not the path: the website is static, so it can
 * only answer one address with a page that chat apps show a preview for.
 */
export const buildInvitationUrl = (token: string): string => `${EVENT_INVITATION_BASE_URL}?code=${token}`;

/**
 * The one 404 for an invite that can't be used, whatever the reason. Its
 * message is the request's logged `errorReason`, so it names the token's hash
 * (`inviteTokenHash`), never the token.
 */
export const inviteNotFound = (token: string): NotFoundException =>
  new NotFoundException(
    RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("Event", "invitation token hash", inviteTokenHash(token)),
  );

/** Every token is a `randomUUID()`, and always has been. */
const TOKEN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** An invite link anywhere in a text: `/join?code=<token>`, or the older `/join/<token>` and `/invite/<token>`, on any host. */
const LINK_IN_TEXT = new RegExp(`/(?:join|invite)(?:/|/?\\?(?:[^#\\s]*&)?code=)(${TOKEN})`, "i");

/**
 * The token in whatever was pasted: an invite link, a message with one in it,
 * or the token alone. Text without an invite comes back as it is, and no event
 * is found for it. The app reads invites by the same rule
 * (`mobile/features/events/lib/invite.ts`); both are tested with the same list.
 */
export const extractInvitationToken = (input: string): string => {
  const trimmed = input.trim();
  return LINK_IN_TEXT.exec(trimmed)?.[1] ?? trimmed;
};
