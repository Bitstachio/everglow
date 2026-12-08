import type { EventResponseDto, PhotoResponseDto } from "@/lib/api/generated";

export type {
  AccessLevel,
  CreateEventDto,
  EventParticipantResponseDto,
  EventResponseDto,
  InvitePreviewResponseDto,
  InvitePreviewState,
  JoinEventDto,
  MemberPhotos,
  NewEventResponseDto,
  PhotoDayResponseDto,
  PhotoResponseDto,
  UpdateEventDto,
  UserLimitsResponseDto,
} from "@/lib/api/generated";
export type { EditEventTextValues } from "./hooks/use-edit-event-text-form";
export type { NewEventValues } from "./hooks/use-new-event-form";

export type Event = EventResponseDto & {
  isJoined?: boolean;
};

export type Photo = PhotoResponseDto;
