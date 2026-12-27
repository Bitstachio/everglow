import { useMutation, useQueryClient } from "@tanstack/react-query";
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
import { getErrorCode } from "@/lib/api/errors";
import { retryOnceOnConflict, uploadImage } from "@/lib/api/upload-image";
import type { AvatarImage } from "../lib/avatar-image";
import { profileKeys } from "./keys";
import type {
  BlockedUserResponseDto,
  DeleteAccountPhotoPolicy,
  PasswordChangeTicketResponseDto,
  UpdateUserDto,
  UserResponseDto,
} from "../types";

export const useUpdateProfileMutation = () => {
  const { updateUser } = useAuth();
  const queryClient = useQueryClient();

  return useMutation<UserResponseDto, Error, UpdateUserDto>({
    mutationFn: async (body) => {
      const { data } = await usersControllerUpdateMe({ body, throwOnError: true });
      return unwrapEnvelope(data);
    },
    onSuccess: (user) => {
      updateUser(user);
      queryClient.setQueryData(profileKeys.me(), user);
    },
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

/** After an avatar race that survived the retry, show whatever the other device set. */
const useRefetchUserAfterAvatarConflict = () => {
  const { updateUser } = useAuth();
  const queryClient = useQueryClient();

  return async (error: unknown) => {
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

export const useSetAvatarMutation = () => {
  const { updateUser } = useAuth();
  const queryClient = useQueryClient();
  const refetchUserAfterAvatarConflict = useRefetchUserAfterAvatarConflict();

  return useMutation<UserResponseDto, Error, AvatarImage>({
    mutationFn: uploadAvatar,
    onSuccess: (user) => {
      updateUser(user);
      queryClient.setQueryData(profileKeys.me(), user);
    },
    onError: refetchUserAfterAvatarConflict,
  });
};

export const useRemoveAvatarMutation = () => {
  const { user, updateUser } = useAuth();
  const queryClient = useQueryClient();
  const refetchUserAfterAvatarConflict = useRefetchUserAfterAvatarConflict();

  return useMutation<void, Error, void>({
    mutationFn: async () => {
      await retryOnceOnConflict(() => usersControllerRemoveAvatar({ throwOnError: true }));
    },
    onSuccess: () => {
      if (!user?.details) return;
      const updated = { ...user, details: { ...user.details, avatarUrl: null } };
      updateUser(updated);
      queryClient.setQueryData(profileKeys.me(), updated);
    },
    onError: refetchUserAfterAvatarConflict,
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
