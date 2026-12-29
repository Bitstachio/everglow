import { useCallback } from "react";
import { useIsMutating, useMutation, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import {
  eventsControllerConfirmCoverUpload,
  eventsControllerCreate,
  eventsControllerCreateCoverUploadUrl,
  eventsControllerDeactivate,
  eventsControllerJoin,
  eventsControllerLeave,
  eventsControllerLiftBan,
  eventsControllerRegenerateInvite,
  eventsControllerRemove,
  eventsControllerRemoveCover,
  eventsControllerRemoveParticipant,
  eventsControllerUpdate,
  eventsControllerUpdateParticipantAccess,
} from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { createApiError, getErrorCode, getErrorMessage, isApiError, mayHaveReachedApi } from "@/lib/api/errors";
import { isConflict, retryOnceOnConflict, uploadImage } from "@/lib/api/upload-image";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { prepareCoverImage, type CoverImage } from "../lib/cover-image";
import { moderationKeys } from "@/features/moderation/api/keys";
import { profileKeys } from "@/features/profile/api/keys";
import { extractInvitationToken } from "../lib/invite";
import { forgetQueue } from "../lib/upload-queue";
import { resetInviteKey } from "./invite-resets";
import { eventsKeys } from "./keys";
import { fetchInvitePreview, fetchRemovedPeople, setListedEvent } from "./queries";
import { forgetRefusal } from "./refusals";
import type { AccessLevel, InviteAccessLevel, MemberPhotos } from "@/lib/api/generated";
import type {
  CreateEventDto,
  EventBanResponseDto,
  EventParticipantResponseDto,
  EventResponseDto,
  JoinEventDto,
  UpdateEventDto,
} from "../types";

const invalidateEventCaches = (queryClient: QueryClient, eventId: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: eventsKeys.all }),
    queryClient.invalidateQueries({ queryKey: eventsKeys.detail(eventId) }),
    queryClient.invalidateQueries({ queryKey: eventsKeys.photos(eventId) }),
    queryClient.invalidateQueries({ queryKey: eventsKeys.participants(eventId) }),
    queryClient.invalidateQueries({ queryKey: eventsKeys.removed(eventId) }),
    // Ending the event or removing someone settles reports too, or hands them to Everglow.
    queryClient.invalidateQueries({ queryKey: moderationKeys.reports(eventId) }),
    // Ending the event frees its place.
    queryClient.invalidateQueries({ queryKey: profileKeys.limits() }),
  ]);

/** Refused because it's no longer theirs to do, or the person has left: what's on screen is old, so load it again. */
const reloadIfRefused = (queryClient: QueryClient, eventId: string, error: Error) => {
  if (isApiError(error) && [403, 404].includes(error.status ?? 0)) void invalidateEventCaches(queryClient, eventId);
};

/** It may have been done without the answer, so load what's on screen again. */
const reloadIfUnanswered = (queryClient: QueryClient, eventId: string, error: Error) => {
  if (mayHaveReachedApi(error)) void invalidateEventCaches(queryClient, eventId);
};

/**
 * Puts the API's answer to a save in the cache, so the change shows at once and
 * the sheet can close. A fetch that began before the save would bring the old
 * value back, so it is cancelled first.
 */
const showSaved = async <T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  update: (known: T | undefined) => T | undefined,
) => {
  await queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData<T>(queryKey, update);
};

export const useCreateEventMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<EventResponseDto, Error, CreateEventDto>({
    mutationFn: async (body) => {
      const { data } = await eventsControllerCreate({ body, throwOnError: true });
      return unwrapEnvelope(data);
    },
    // The new roll opens from the cache, and counts toward the account's active rolls.
    onSuccess: (event) => {
      queryClient.setQueryData(eventsKeys.detail(event.id), event);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
      void queryClient.invalidateQueries({ queryKey: profileKeys.limits() });
    },
  });
};

const tokenOf = ({ invitationUrl }: JoinEventDto) => extractInvitationToken(invitationUrl) ?? invitationUrl;

export const useJoinEventMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<EventResponseDto | Pick<EventResponseDto, "id">, Error, JoinEventDto>({
    mutationFn: async (body) => {
      try {
        const { data } = await eventsControllerJoin({ body, throwOnError: true });
        return unwrapEnvelope(data);
      } catch (error) {
        if (!mayHaveReachedApi(error)) throw error;
        // They may be in without the answer. The invite says, and which event it is.
        const invite = await fetchInvitePreview(tokenOf(body)).catch(() => null);
        if (!invite) throw error;
        // They aren't in, so this is certain: no longer an error that may have worked.
        if (invite.state !== "ALREADY_A_MEMBER" || !invite.eventId) throw createApiError(getErrorMessage(error));
        return { id: invite.eventId };
      }
    },
    onSuccess: async (event, body) => {
      // The invite's preview no longer holds: the caller is in the event now.
      queryClient.removeQueries({ queryKey: eventsKeys.invitePreview(tokenOf(body)) });
      // The event opens from this answer at once and loads again behind it. It also ends the
      // refusal of the event and its photos, if they were removed from it before.
      if ("title" in event) await showSaved<EventResponseDto>(queryClient, eventsKeys.detail(event.id), () => event);
      forgetRefusal(queryClient, "event", event.id);
      forgetRefusal(queryClient, "photos", event.id);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.detail(event.id) });
      void queryClient.invalidateQueries({ queryKey: eventsKeys.photos(event.id) });
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
  });
};

export const useUpdateEventMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  return useMutation<EventResponseDto, Error, UpdateEventDto>({
    mutationFn: async (body) => {
      const { data } = await eventsControllerUpdate({ path: { eventId }, body, throwOnError: true });
      return unwrapEnvelope(data);
    },
    // People and photos don't change with the event's own details. Home is refetched
    // behind the closed sheet: a new date can move the event in its list.
    onSuccess: async (event) => {
      await showSaved<EventResponseDto>(queryClient, eventsKeys.detail(eventId), () => event);
      setListedEvent(queryClient, eventId, event);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
  });
};

export const useDeleteEventMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: async (eventId) => {
      await eventsControllerRemove({ path: { eventId }, throwOnError: true }).catch((error: unknown) => {
        // Gone already, as after a first try whose answer was lost: that is what they asked for.
        if (getErrorCode(error) !== "NOT_FOUND") throw error;
      });
    },
    onSuccess: (_data, eventId) => {
      // Only Home's list: the roll's own queries would refetch to a 404 on the
      // screens still open over it. They go with those screens, to garbage collection.
      setListedEvent(queryClient, eventId, null);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
    onError: (error, eventId) => reloadIfUnanswered(queryClient, eventId, error),
  });
};

/** Cut the roll: closes the gallery now for everyone. Organizers only; it works on a suspended roll too. */
export const useDeactivateEventMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<EventResponseDto, Error, string>({
    mutationFn: async (eventId) => {
      const { data } = await eventsControllerDeactivate({ path: { eventId }, throwOnError: true });
      return unwrapEnvelope(data);
    },
    // The event says that it ended at once; its photos, people and reports load again behind it.
    onSuccess: async (event, eventId) => {
      await showSaved<EventResponseDto>(queryClient, eventsKeys.detail(eventId), () => event);
      setListedEvent(queryClient, eventId, event);
      void invalidateEventCaches(queryClient, eventId);
    },
    // It may have ended without the answer.
    onError: (error, eventId) => {
      if (mayHaveReachedApi(error)) void invalidateEventCaches(queryClient, eventId);
    },
  });
};

type LeaveEventInput = {
  eventId: string;
  /** What happens to the frames you added. A closed roll has already lost them, so it stays KEEP. */
  photos: MemberPhotos;
};

export const useLeaveEventMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, LeaveEventInput>({
    mutationFn: async ({ eventId, photos }) => {
      await eventsControllerLeave({ path: { eventId }, query: { photos }, throwOnError: true });
    },
    onSuccess: async (_data, { eventId }) => {
      // Frames still uploading can no longer land on the roll.
      forgetQueue(eventId);
      // Membership is gone: refetching these active queries now only returns 403.
      // Cancel and evict them before navigating away. Home refreshes behind that.
      const keys = [eventsKeys.detail(eventId), eventsKeys.photos(eventId), eventsKeys.participants(eventId)];
      await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      keys.forEach((queryKey) => queryClient.removeQueries({ queryKey }));
      setListedEvent(queryClient, eventId, null);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
  });
};

export const useRemoveEventParticipantMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, { targetUserId: string; photos: MemberPhotos }>({
    // KEEP is the API's default, so only DELETE goes on the wire (11.4).
    mutationFn: async ({ targetUserId, photos }) => {
      await eventsControllerRemoveParticipant({
        path: { eventId, targetUserId },
        ...(photos === "DELETE" ? { query: { photos } } : {}),
        throwOnError: true,
      });
    },
    // Their photos may go with them, so the rest is refetched too, in the background.
    onSuccess: async (_data, { targetUserId }) => {
      await showSaved<EventParticipantResponseDto[]>(queryClient, eventsKeys.participants(eventId), (people) =>
        people?.filter((person) => person.userId !== targetUserId),
      );
      void invalidateEventCaches(queryClient, eventId);
    },
    onError: (error) => {
      reloadIfRefused(queryClient, eventId, error);
      reloadIfUnanswered(queryClient, eventId, error);
    },
  });
};

/**
 * Lets someone who was removed join again with an invite. It doesn't put them
 * back in the event, and nobody is told. Without an answer it may have worked
 * all the same, so the list decides: if they aren't on it any more, it did.
 */
export const useLetBackInMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: async (userId) => {
      try {
        await eventsControllerLiftBan({ path: { eventId, userId }, throwOnError: true });
      } catch (error) {
        if (!mayHaveReachedApi(error)) throw error;
        const removed = await fetchRemovedPeople(eventId).catch(() => null);
        if (!removed || removed.some((person) => person.userId === userId)) throw error;
      }
    },
    onSuccess: async (_data, userId) => {
      await showSaved<EventBanResponseDto[]>(queryClient, eventsKeys.removed(eventId), (people) =>
        people?.filter((person) => person.userId !== userId),
      );
      void queryClient.invalidateQueries({ queryKey: eventsKeys.removed(eventId) });
    },
    onError: (error) => reloadIfRefused(queryClient, eventId, error),
  });
};

/** Organizer changes someone else's role on the event (promote, demote, or viewer). */
export const useUpdateParticipantAccessMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  return useMutation<EventParticipantResponseDto, Error, { targetUserId: string; accessLevel: AccessLevel }>({
    mutationFn: async ({ targetUserId, accessLevel }) => {
      const { data } = await eventsControllerUpdateParticipantAccess({
        path: { eventId, targetUserId },
        body: { accessLevel },
        throwOnError: true,
      });
      return unwrapEnvelope(data);
    },
    onSuccess: async (saved) => {
      await showSaved<EventParticipantResponseDto[]>(queryClient, eventsKeys.participants(eventId), (people) =>
        people?.map((person) => (person.userId === saved.userId ? saved : person)),
      );
      void queryClient.invalidateQueries({ queryKey: eventsKeys.participants(eventId) });
    },
    onError: (error) => {
      reloadIfRefused(queryClient, eventId, error);
      reloadIfUnanswered(queryClient, eventId, error);
    },
  });
};

/**
 * Refreshes a roll after photos were added: its photos, and the event too,
 * since its storage usage changed and a gallery that closed mid-upload has a
 * new galleryState. The upload itself runs in the queue (`lib/upload-queue.ts`).
 */
export const useRefreshEventAfterUpload = () => {
  const queryClient = useQueryClient();

  return useCallback(
    (eventId: string) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: eventsKeys.photos(eventId) }, { throwOnError: true }),
        queryClient.invalidateQueries({ queryKey: eventsKeys.detail(eventId) }, { throwOnError: true }),
        // The roll call counts each member's frames, and leaving asks about yours (13.2).
        // A failed refetch here keeps the queue's uploaded rows no longer than the others do.
        queryClient.invalidateQueries({ queryKey: eventsKeys.participants(eventId) }),
      ]),
    [queryClient],
  );
};

const uploadEventCover = (eventId: string, image: CoverImage): Promise<EventResponseDto> =>
  uploadImage({
    uri: image.uri,
    contentType: image.contentType,
    tooLargeMessage: "This photo is too large to use as a cover.",
    mint: async (file) => {
      const { data } = await eventsControllerCreateCoverUploadUrl({
        path: { eventId },
        body: file,
        throwOnError: true,
      });
      return unwrapEnvelope(data);
    },
    confirm: async (uploadId) => {
      const { data } = await eventsControllerConfirmCoverUpload({
        path: { eventId },
        body: { uploadId },
        throwOnError: true,
      });
      return unwrapEnvelope(data);
    },
  });

/**
 * A 409 that survived the retry means another organizer keeps changing the
 * cover, and a 403 means the caller is no longer an organizer. Either way the
 * event on screen is stale: refetch it, and the members so the settings screen
 * notices a lost role. Without an answer the change may have been made: it is
 * loaded again behind the message, which doesn't wait for a slow connection.
 */
const useRefreshEventAfterCoverError = (eventId: string) => {
  const queryClient = useQueryClient();

  return async (error: unknown) => {
    if (mayHaveReachedApi(error)) void invalidateEventCaches(queryClient, eventId);
    if (!isConflict(error) && !(isApiError(error) && error.status === 403)) return;
    await invalidateEventCaches(queryClient, eventId);
  };
};

const setCoverKey = (eventId: string) => ["events", eventId, "setCover"];
/** New event's cover is one hook for any event, so its event is in the variables. */
const setNewCoverKey = ["events", "setNewCover"];
type NewEventCover = { eventId: string; image: CoverImage };
const removeCoverKey = (eventId: string) => ["events", eventId, "removeCover"];

/** What is happening to an event's cover, also when it was started before the screen was left and opened again. */
export const useEventCoverChange = (eventId: string): "uploading" | "removing" | null => {
  const uploading = useIsMutating({ mutationKey: setCoverKey(eventId) });
  const uploadingNew = useIsMutating({
    mutationKey: setNewCoverKey,
    predicate: ({ state }) => (state.variables as NewEventCover | undefined)?.eventId === eventId,
  });
  const removing = useIsMutating({ mutationKey: removeCoverKey(eventId) });
  return uploading || uploadingNew ? "uploading" : removing ? "removing" : null;
};

/** Preparing the photo takes a moment for a large one, so it is part of the upload. */
export const useSetEventCoverMutation = (eventId: string) => {
  const queryClient = useQueryClient();
  const refreshEventAfterCoverError = useRefreshEventAfterCoverError(eventId);

  return useMutation<EventResponseDto, Error, { photo: PickedImage; crop: CropRect }>({
    mutationKey: setCoverKey(eventId),
    mutationFn: async ({ photo, crop }) => uploadEventCover(eventId, await prepareCoverImage(photo, crop)),
    onSuccess: (event) => {
      queryClient.setQueryData(eventsKeys.detail(eventId), event);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
    onError: refreshEventAfterCoverError,
  });
};

export const useRemoveEventCoverMutation = (eventId: string) => {
  const queryClient = useQueryClient();
  const refreshEventAfterCoverError = useRefreshEventAfterCoverError(eventId);

  return useMutation<void, Error, void>({
    mutationKey: removeCoverKey(eventId),
    mutationFn: async () => {
      await retryOnceOnConflict(() => eventsControllerRemoveCover({ path: { eventId }, throwOnError: true }));
    },
    onSuccess: () => {
      const eventKey = eventsKeys.detail(eventId);
      queryClient.setQueryData<EventResponseDto>(eventKey, (event) => event && { ...event, coverUrl: null }, {
        // Not the API's answer about the event, which is as old as it was.
        updatedAt: queryClient.getQueryState(eventKey)?.dataUpdatedAt,
      });
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
    onError: refreshEventAfterCoverError,
  });
};

/**
 * Takes an invite that may have been reset off the event and off Home's copy
 * of it, so a code that may no longer work isn't shown or shared, also after a
 * restart. It is back as soon as the API has answered about the event.
 */
const holdBackInvite = async (queryClient: QueryClient, eventId: string, accessLevel: InviteAccessLevel) => {
  const eventKey = eventsKeys.detail(eventId);
  // An answer from before the reset would bring the old code back.
  await Promise.all([eventKey, eventsKeys.all].map((queryKey) => queryClient.cancelQueries({ queryKey })));
  let before: EventResponseDto["invites"] = [];
  const change = (edit: (event: EventResponseDto) => EventResponseDto) => {
    const listed = queryClient
      .getQueriesData<EventResponseDto[]>({ queryKey: eventsKeys.all })
      .flatMap(([, events]) => events ?? [])
      .find((event) => event.id === eventId);
    // Opened from Home's copy, the page may not have had the event's own answer yet.
    const shown = queryClient.getQueryData<EventResponseDto>(eventKey) ?? listed;
    if (listed) setListedEvent(queryClient, eventId, edit(listed));
    if (shown)
      queryClient.setQueryData(eventKey, edit(shown), {
        // Not the API's answer about the event, which is as old as it was.
        updatedAt: queryClient.getQueryState(eventKey)?.dataUpdatedAt ?? 0,
      });
  };
  const isHeld = (invite: EventResponseDto["invites"][number]) => invite.accessLevel === accessLevel;
  change((event) => {
    before = event.invites;
    return { ...event, invites: event.invites.filter((invite) => !isHeld(invite)) };
  });
  /** Gives the code back, unless the event has answered with one since. */
  return () => change((event) => (event.invites.some(isHeld) ? event : { ...event, invites: before }));
};

/** A new link and QR for one invite; the old ones stop working and the other invite keeps its own. */
export const useRegenerateInviteMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  return useMutation<EventResponseDto, Error, InviteAccessLevel, { giveBack: () => void }>({
    mutationKey: resetInviteKey(eventId),
    mutationFn: async (accessLevel) => {
      const { data } = await eventsControllerRegenerateInvite({ path: { eventId, accessLevel }, throwOnError: true });
      return unwrapEnvelope(data);
    },
    onSuccess: async (event) => {
      await showSaved<EventResponseDto>(queryClient, eventsKeys.detail(eventId), () => event);
      // Home's copy too: its old code mustn't show if the reload gets no answer.
      setListedEvent(queryClient, eventId, event);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
    // From the tap on: the app may be closed before the answer, and Home's copy is there after a restart.
    onMutate: async (accessLevel) => ({ giveBack: await holdBackInvite(queryClient, eventId, accessLevel) }),
    onError: async (error, accessLevel, held) => {
      // What loaded while it was on its way may have brought the code back.
      if (mayHaveReachedApi(error)) await holdBackInvite(queryClient, eventId, accessLevel);
      else held?.giveBack();
      void invalidateEventCaches(queryClient, eventId);
    },
  });
};

/**
 * 04.5 A new roll's first frame. It is picked before the roll exists, so the
 * roll is named when the upload starts rather than when the hook is created.
 */
export const useSetNewEventCoverMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<EventResponseDto, Error, NewEventCover>({
    mutationKey: setNewCoverKey,
    mutationFn: ({ eventId, image }) => uploadEventCover(eventId, image),
    onSuccess: (event) => {
      queryClient.setQueryData(eventsKeys.detail(event.id), event);
      void queryClient.invalidateQueries({ queryKey: eventsKeys.all });
    },
    // It may have been added without the answer.
    onError: (error, { eventId }) => {
      if (mayHaveReachedApi(error)) void invalidateEventCaches(queryClient, eventId);
    },
  });
};
