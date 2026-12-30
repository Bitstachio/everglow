import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { useTellIfLeft } from "@/hooks/use-tell-if-left";
import { getErrorCode, getErrorMessage, isConnectionError } from "@/lib/api/errors";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useUpdateProfileMutation } from "../api/mutations";
import { editUsernameSchema, normalizeUsername, type EditUsernameValues, type UsernameView } from "../lib/username";
import { useUsernameAvailability } from "./use-username-availability";
import { useUsernameView } from "./use-username-view";

export type { EditUsernameValues };

type UseEditUsernameFormParams = {
  initialUsername: string;
  onSuccess: () => void;
  /** USERNAME_CHANGE_LIMITED: both changes are used. Refresh the profile to learn when it opens again. */
  onLimited?: () => void;
};

export const useEditUsernameForm = ({ initialUsername, onSuccess, onLimited }: UseEditUsernameFormParams) => {
  const { t } = useTranslation(["you", "common"]);
  const mutation = useUpdateProfileMutation();
  const { start, finish } = useOneAtATime();
  const tellIfLeft = useTellIfLeft();
  const form = useForm<EditUsernameValues>({
    resolver: zodResolver(editUsernameSchema),
    defaultValues: { username: initialUsername },
    mode: "onTouched",
  });
  const { reset, control } = form;
  const typed = useWatch({ control, name: "username" }) ?? "";
  // The name as it is saved. A keyboard adds a space after a suggestion: that isn't a change, and no message shows it.
  const username = normalizeUsername(typed);
  const isChanged = username !== normalizeUsername(initialUsername);
  const availability = useUsernameAvailability(typed, { currentUsername: initialUsername });
  const { view: typedView, onLeaveField, onTaken } = useUsernameView(typed, availability);
  const view: UsernameView = isChanged ? typedView : { kind: "idle" };

  useEffect(() => {
    reset({ username: initialUsername }, { keepDirtyValues: true });
  }, [initialUsername, reset]);

  const save = form.handleSubmit(async ({ username: raw }) => {
    const username = normalizeUsername(raw);
    if (username === normalizeUsername(initialUsername)) {
      reset({ username });
      return;
    }
    if (!availability.canSubmit) return;

    form.clearErrors("root");
    try {
      // iOS's swipe back can still leave the page while this saves.
      const saved = await tellIfLeft(mutation.mutateAsync({ username }), (error) =>
        isConnectionError(error)
          ? { title: t("username.unconfirmed"), body: t("username.unconfirmedBody") }
          : { title: t("username.failedAway"), body: getErrorMessage(error, t("common:actions.tryAgain")) },
      );
      if (!saved) return;
      reset({ username });
      onSuccess();
    } catch (error) {
      const code = getErrorCode(error);
      if (code === "USERNAME_TAKEN" || code === "USERNAME_RESERVED") {
        onTaken();
        return;
      }
      if (code === "USERNAME_CHANGE_LIMITED" && onLimited) {
        onLimited();
        return;
      }
      form.setError("root.server", {
        message: isConnectionError(error)
          ? `${t("username.unconfirmed")}. ${t("username.unconfirmedBody")}`
          : getErrorMessage(error, t("username.failed")),
      });
    }
  });
  const onSubmit = async () => {
    if (start()) await save().finally(finish);
  };

  // The save error is read here, where the form lives. A component that is only handed the form isn't
  // redrawn when its state changes: the form stays the same object.
  return {
    form,
    username,
    isChanged,
    view,
    onLeaveField,
    saveError: form.formState.errors.root?.server?.message,
    onSubmit,
    availability,
  };
};
