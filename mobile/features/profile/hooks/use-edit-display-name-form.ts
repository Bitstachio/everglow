import { zodResolver } from "@hookform/resolvers/zod";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorMessage } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
import type { TFunction } from "i18next";
import { useEffect, useMemo } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useUpdateProfileMutation } from "../api/mutations";
import type { EditDisplayNameValues } from "../types";

const makeEditDisplayNameSchema = (t: TFunction<"you">) =>
  z.object({
    name: z.string().trim().min(1, t("editCard.nameRequired")).max(255, t("editCard.nameTooLong")),
  });

type UseEditDisplayNameFormParams = {
  initialName: string;
  onSuccess: () => void;
};

export const useEditDisplayNameForm = ({ initialName, onSuccess }: UseEditDisplayNameFormParams) => {
  const { t } = useTranslation("you");
  const mutation = useUpdateProfileMutation();
  const { start, finish } = useOneAtATime();
  const schema = useMemo(() => makeEditDisplayNameSchema(t), [t]);
  const form = useForm<EditDisplayNameValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: initialName },
    mode: "onTouched",
  });
  const { reset } = form;

  useEffect(() => {
    reset({ name: initialName }, { keepDirtyValues: true });
  }, [initialName, reset]);

  const onSubmit = () =>
    form.handleSubmit(async ({ name }) => {
      if (name === initialName) {
        reset({ name });
        onSuccess();
        return;
      }
      if (!start()) return;
      form.clearErrors("root");
      try {
        await mutation.mutateAsync({ name });
        reset({ name });
        onSuccess();
      } catch (error) {
        if (offerSignInAgain(error)) return;
        form.setError("root.server", {
          message: getErrorMessage(error, t("editCard.failed")),
        });
      } finally {
        finish();
      }
    })();

  return { form, onSubmit };
};
