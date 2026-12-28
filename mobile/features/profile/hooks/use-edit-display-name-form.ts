import { zodResolver } from "@hookform/resolvers/zod";
import { useClearSaveError } from "@/hooks/use-clear-save-error";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorMessage } from "@/lib/api/errors";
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
  useClearSaveError(form);

  useEffect(() => {
    reset({ name: initialName }, { keepDirtyValues: true });
  }, [initialName, reset]);

  const save = form.handleSubmit(async ({ name }) => {
    if (name === initialName) {
      reset({ name });
      onSuccess();
      return;
    }
    form.clearErrors("root");
    try {
      await mutation.mutateAsync({ name });
      reset({ name });
      onSuccess();
    } catch (error) {
      form.setError("root.server", {
        message: getErrorMessage(error, t("editCard.failed")),
      });
    }
  });
  const onSubmit = async () => {
    if (start()) await save().finally(finish);
  };

  return { form, onSubmit };
};
