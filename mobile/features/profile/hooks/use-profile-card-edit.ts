import { useAuth } from "@/context/auth-context";
import { formatDate } from "@/lib/format-date";
import { useCallback, useState } from "react";
import { useChangeAvatar } from "./use-change-avatar";
import { useEditDisplayNameForm } from "./use-edit-display-name-form";
import { useEditUsernameForm } from "./use-edit-username-form";

export type ProfileCardEditMode = "name" | "username" | null;

/**
 * Name and username editing on the You card. The screen stays put; only the
 * card field and the chrome under it change.
 */
export const useProfileCardEdit = () => {
  const { user, refreshProfile } = useAuth();
  const [editing, setEditing] = useState<ProfileCardEditMode>(null);
  const initialName = user?.details?.name ?? "";
  const initialUsername = user?.details?.username ?? "";
  const close = useCallback(() => setEditing(null), []);
  const name = useEditDisplayNameForm({ initialName, onSuccess: close });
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
    setEditing("name");
  }, [initialName, name.form]);

  const startUsername = useCallback(() => {
    username.form.reset({ username: initialUsername });
    setEditing("username");
  }, [initialUsername, username.form]);

  const cancel = useCallback(() => {
    name.form.reset({ name: initialName });
    username.form.reset({ username: initialUsername });
    setEditing(null);
  }, [initialName, initialUsername, name.form, username.form]);

  return {
    editing,
    opensOn,
    displayName: initialName,
    nameForm: name.form,
    onSaveName: name.onSubmit,
    usernameForm: username.form,
    onSaveUsername: username.onSubmit,
    availability: username.availability,
    hasAvatar: avatar.hasAvatar,
    isUpdatingAvatar: avatar.isUpdatingAvatar,
    onChangePhoto: avatar.handleChangeAvatar,
    avatarCrop: avatar.avatarCrop,
    startName,
    startUsername,
    cancel,
  };
};
