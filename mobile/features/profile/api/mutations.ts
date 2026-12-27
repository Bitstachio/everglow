import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/auth-context";
import {
  blocksControllerUnblock,
  usersControllerConfirmAvatarUpload,
  usersControllerCreateAvatarUploadUrl,
  usersControllerCreatePasswordChangeTicket,
  usersControllerFindMe,
  usersControllerRemoveAvatar,
  usersControllerRemoveMe,
  usersControllerUpdateMe,
} from "@/lib/api/generated";
import { unwrapEnvelope } from "@/lib/api/envelope";
import { getErrorCode, isConnectionError } from "@/lib/api/errors";
import { retryOnceOnConflict, uploadImage } from "@/lib/api/upload-image";
import type { CropRect, PickedImage } from "@/lib/prepare-image";
import { prepareAvatarImage, type AvatarImage } from "../lib/avatar-image";
import { profileKeys } from "./keys";
import type {
  BlockedUserResponseDto,
  DeleteAccountPhotoPolicy,
  PasswordChangeTicketResponseDto,
  UpdateUserDto,
  UserResponseDto,
} from "../types";

/** A change without an answer may have been made: loads the profile again, without holding up the message. */
const useReloadProfileIfUnanswered = () => {
  const { refreshProfile } = useAuth();
  const queryClient = useQueryClient();

  return (error: unknown) => {
    if (!isConnectionError(error)) return;
    void queryClient.invalidateQueries({ queryKey: profileKeys.me() });
    refreshProfile().catch(() => undefined);
  };
};

export const useUpdateProfileMutation = () => {
  const { updateUser } = useAuth();
  const queryClient = useQueryClient();
  const reloadIfUnanswered = useReloadProfileIfUnanswered();

  return useMutation<UserResponseDto, Error, UpdateUserDto>({
    mutationFn: async (body) => {
      const { data } = await usersControllerUpdateMe({ body, throwOnError: true });
      return unwrapEnvelope(data);
    },
    onSuccess: (user) => {
      updateUser(user);
      queryClient.setQueryData(profileKeys.me(), user);
    },
    onError: reloadIfUnanswered,
  });
};

export const useDeleteProfileMutation = () => {
  // `photos` is required by the API: KEEP leaves the photos in the events they
  // were added to with the uploader removed, DELETE removes them everywhere.
  // Both are irreversible, so the caller has to say which one it wants. The
  // caller signs out next, and signing out clears every cached query.
  return useMutation<void, Error, DeleteAccountPhotoPolicy>({
    mutationFn: async (photos) => {
      await usersControllerRemoveMe({ query: { photos }, throwOnError: true });
    },
  });
};

export const useCreatePasswordChangeTicketMutation = () => {
  return useMutation<PasswordChangeTicketResponseDto, Error, void>({
    mutationFn: async () => {
      const { data } = await usersControllerCreatePasswordChangeTicket({ throwOnError: true });
      return unwrapEnvelope(data);
    },
  });
};

const uploadAvatar = (image: AvatarImage): Promise<UserResponseDto> =>
  uploadImage({
    uri: image.uri,
    contentType: image.contentType,
    tooLargeMessage: "This photo is too large to use as a profile photo.",
    mint: async (file) => {
      const { data } = await usersControllerCreateAvatarUploadUrl({ body: file, throwOnError: true });
      return unwrapEnvelope(data);
    },
    confirm: async (uploadId) => {
      const { data } = await usersControllerConfirmAvatarUpload({ body: { uploadId }, throwOnError: true });
      return unwrapEnvelope(data);
    },
  });

/** After an avatar race that survived the retry, or no answer, show whatever is there now. */
const useRefetchUserAfterAvatarError = () => {
  const { updateUser } = useAuth();
  const queryClient = useQueryClient();
  const reloadIfUnanswered = useReloadProfileIfUnanswered();

  return async (error: unknown) => {
    reloadIfUnanswered(error);
    if (getErrorCode(error) !== "AVATAR_CHANGED_CONCURRENTLY") return;
    try {
      const { data } = await usersControllerFindMe({ throwOnError: true });
      const user = unwrapEnvelope(data);
      updateUser(user);
      queryClient.setQueryData(profileKeys.me(), user);
    } catch {
      // The original error is what the user needs to see; a failed refresh adds nothing.
    }
  };
};

const AVATAR_KEY = ["profile", "avatar"] as const;

/** Whether the profile photo is changing, also when that was started before the page was left and opened again. */
export const useIsChangingAvatar = () => useIsMutating({ mutationKey: AVATAR_KEY }) > 0;

/** Preparing the photo takes a moment for a large one, so it is part of the upload. */
export const useSetAvatarMutation = () => {
  const { updateUser } = useAuth();
  const queryClient = useQueryClient();
  const refetchUserAfterAvatarError = useRefetchUserAfterAvatarError();

  return useMutation<UserResponseDto, Error, { photo: PickedImage; crop: CropRect }>({
    mutationKey: AVATAR_KEY,
    mutationFn: async ({ photo, crop }) => uploadAvatar(await prepareAvatarImage(photo, crop)),
    onSuccess: (user) => {
      updateUser(user);
      queryClient.setQueryData(profileKeys.me(), user);
    },
    onError: refetchUserAfterAvatarError,
  });
};

export const useRemoveAvatarMutation = () => {
  const { user, updateUser } = useAuth();
  const queryClient = useQueryClient();
  const refetchUserAfterAvatarError = useRefetchUserAfterAvatarError();

  return useMutation<void, Error, void>({
    mutationKey: AVATAR_KEY,
    mutationFn: async () => {
      await retryOnceOnConflict(() => usersControllerRemoveAvatar({ throwOnError: true }));
    },
    onSuccess: () => {
      if (!user?.details) return;
      const updated = { ...user, details: { ...user.details, avatarUrl: null } };
      updateUser(updated);
      queryClient.setQueryData(profileKeys.me(), updated);
    },
    onError: refetchUserAfterAvatarError,
  });
};

const UNBLOCK_KEY = ["profile", "unblock"] as const;

/** Every roll's photos and roll call, whichever roll: blocks hide photos and mark the roll call. */
const EVENT_QUERIES_AFTER_UNBLOCK = [
  [{ _id: "photosControllerListPhotos" }],
  [{ _id: "eventsControllerGetParticipants" }],
];

/**
 * Unblock someone. Silent: they are never told. The row leaves the list at
 * once and comes back if the request fails.
 */
export const useUnblockMutation = () => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string, { previous?: BlockedUserResponseDto[] }>({
    mutationKey: UNBLOCK_KEY,
    mutationFn: async (userId) => {
      await blocksControllerUnblock({ path: { userId }, throwOnError: true });
    },
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: profileKeys.blocks() });
      const previous = queryClient.getQueryData<BlockedUserResponseDto[]>(profileKeys.blocks());
      queryClient.setQueryData<BlockedUserResponseDto[]>(profileKeys.blocks(), (items) =>
        items?.filter((item) => item.userId !== userId),
      );
      return { previous };
    },
    onError: (_error, userId, context) => {
      // Put back only this person, before whoever came after them: the list may have changed since.
      const previous = context?.previous ?? [];
      const place = previous.findIndex((item) => item.userId === userId);
      if (place < 0) return;
      const after = new Set(previous.slice(place + 1).map((item) => item.userId));
      queryClient.setQueryData<BlockedUserResponseDto[]>(profileKeys.blocks(), (items) => {
        if (!items || items.some((item) => item.userId === userId)) return items;
        const next = items.findIndex((item) => after.has(item.userId));
        const at = next < 0 ? items.length : next;
        return [...items.slice(0, at), previous[place], ...items.slice(at)];
      });
    },
    onSettled: async () => {
      // Refetch once the last of several quick unblocks settles, so an earlier refetch can't bring a row back.
      if (queryClient.isMutating({ mutationKey: UNBLOCK_KEY }) > 1) return;
      await Promise.all(
        [profileKeys.blocks(), ...EVENT_QUERIES_AFTER_UNBLOCK].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
  });
};
