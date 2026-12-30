import { useAuth } from "@/context/auth-context";
import { formatDate } from "@/lib/format-date";
import { useCallback, useState } from "react";
import { useChangeAvatar } from "./use-change-avatar";
import { useEditDisplayNameForm } from "./use-edit-display-name-form";
import { useEditUsernameForm } from "./use-edit-username-form";

export type ProfileCardEditMode = "username" | null;

/**
 * Name and username editing on the You card. The name opens in a sheet over
 * the screen; the username is edited on the card, with its checks under it.
 */
export const useProfileCardEdit = () => {
  const { user, refreshProfile } = useAuth();
  const [editing, setEditing] = useState<ProfileCardEditMode>(null);
  const [nameVisible, setNameVisible] = useState(false);
  const initialName = user?.details?.name ?? "";
  const initialUsername = user?.details?.username ?? "";
  const close = useCallback(() => setEditing(null), []);
  const closeNameSheet = useCallback(() => setNameVisible(false), []);
  const name = useEditDisplayNameForm({ initialName, onSuccess: closeNameSheet });
  const username = useEditUsernameForm({
    initialUsername,
    onSuccess: close,
    onLimited: () => {
      refreshProfile().catch(() => undefined);
    },
  });
  const avatar = useChangeAvatar();

  // Read once: a date that passes while You is open waits for the next visit.
  const [openedAt] = useState(() => Date.now());
  const availableAt = user?.details?.usernameChangeAvailableAt;
  const opensOn = availableAt && new Date(availableAt).getTime() > openedAt ? formatDate(availableAt) : null;

  const startName = useCallback(() => {
    name.form.reset({ name: initialName });
    setNameVisible(true);
  }, [initialName, name.form]);

  const nameSubmitting = name.form.formState.isSubmitting;
  const cancelName = useCallback(() => {
    if (nameSubmitting) return;
    setNameVisible(false);
  }, [nameSubmitting]);

  const startUsername = useCallback(() => {
    username.form.reset({ username: initialUsername });
    setEditing("username");
  }, [initialUsername, username.form]);

  const usernameSubmitting = username.form.formState.isSubmitting;
  const cancel = useCallback(() => {
    if (usernameSubmitting) return;
    username.form.reset({ username: initialUsername });
    setEditing(null);
  }, [initialUsername, username.form, usernameSubmitting]);

  return {
    editing,
    opensOn,
    displayName: initialName,
    nameVisible,
    nameForm: name.form,
    onSaveName: name.onSubmit,
    cancelName,
    usernameForm: username.form,
    username: username.username,
    isUsernameChanged: username.isChanged,
    usernameView: username.view,
    onLeaveUsername: username.onLeaveField,
    usernameSaveError: username.saveError,
    onSaveUsername: username.onSubmit,
    availability: username.availability,
    hasAvatar: avatar.hasAvatar,
    isUpdatingAvatar: avatar.isUpdatingAvatar,
    onChangePhoto: avatar.handleChangeAvatar,
    avatarMenu: avatar.avatarMenu,
    avatarCrop: avatar.avatarCrop,
    startName,
    startUsername,
    cancel,
  };
};
