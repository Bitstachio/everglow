import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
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
  const { t } = useTranslation("you");
  const mutation = useUpdateProfileMutation();
  const { start, finish } = useOneAtATime();
  const form = useForm<EditUsernameValues>({
    resolver: zodResolver(editUsernameSchema),
    defaultValues: { username: initialUsername },
    mode: "onTouched",
  });
  const { reset, control } = form;
  const username = useWatch({ control, name: "username" });
  const availability = useUsernameAvailability(username ?? "", { currentUsername: initialUsername });
  const { view: typedView, onLeaveField, onTaken } = useUsernameView(username ?? "", availability);
  const view: UsernameView = form.formState.isDirty ? typedView : { kind: "idle" };

  useEffect(() => {
    reset({ username: initialUsername }, { keepDirtyValues: true });
  }, [initialUsername, reset]);

  const onSubmit = () =>
    form.handleSubmit(async ({ username: raw }) => {
      const username = normalizeUsername(raw);
      if (username === normalizeUsername(initialUsername)) {
        reset({ username });
        return;
      }
      if (!availability.canSubmit) return;

      if (!start()) return;
      form.clearErrors("root");
      try {
        await mutation.mutateAsync({ username });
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
        if (offerSignInAgain(error)) return;
        form.setError("root.server", {
          message: getErrorMessage(error, t("username.failed")),
        });
      } finally {
        finish();
      }
    })();

  // The save error is read here, where the form lives. A component that is only handed the form isn't
  // redrawn when its state changes: the form stays the same object.
  return {
    form,
    username: username ?? "",
    view,
    onLeaveField,
    saveError: form.formState.errors.root?.server?.message,
    onSubmit,
    availability,
  };
};
