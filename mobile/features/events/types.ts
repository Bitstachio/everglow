import type { EventResponseDto, PhotoResponseDto } from "@/lib/api/generated";

export type {
  AccessLevel,
  CreateEventDto,
  EventBanResponseDto,
  EventParticipantResponseDto,
  EventResponseDto,
  InvitePreviewResponseDto,
  PublicInviteResponseDto,
  InvitePreviewState,
  JoinEventDto,
  MemberPhotos,
  NewEventResponseDto,
  PhotoResponseDto,
  UpdateEventDto,
  UserLimitsResponseDto,
} from "@/lib/api/generated";

/** The event's name or its description, while it is being edited. */
export type EditEventTextValues = {
  text: string;
};

export type Event = EventResponseDto & {
  isJoined?: boolean;
};

export type Photo = PhotoResponseDto;
