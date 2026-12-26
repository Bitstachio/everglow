import { zodResolver } from "@hookform/resolvers/zod";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorMessage } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useUpdateEventMutation } from "../api/mutations";
import type { EditEventTextValues, UpdateEventDto } from "../types";

export type EventTextField = "title" | "description";

/** What differs between the event's name and its note for guests. */
export const EVENT_TEXT_FIELDS = {
  title: {
    maxLength: 100,
    required: "settings.editName.required",
    tooLong: "settings.editName.tooLong",
    failed: "settings.editName.failed",
    payload: (text: string): UpdateEventDto => ({ title: text }),
  },
  description: {
    maxLength: 255,
    // The note is optional: saving it blank removes it.
    required: null,
    tooLong: "settings.editNote.tooLong",
    failed: "settings.editNote.failed",
    payload: (text: string): UpdateEventDto => ({ description: text || null }),
  },
} as const;

type UseEditEventTextFormParams = {
  eventId: string;
  field: EventTextField;
  initialText: string;
  onSuccess: () => void;
};

/** Saves the event's name or its note for guests from settings. */
export const useEditEventTextForm = ({ eventId, field, initialText, onSuccess }: UseEditEventTextFormParams) => {
  const { t } = useTranslation("event");
  const mutation = useUpdateEventMutation(eventId);
  const { start, finish } = useOneAtATime();
  const config = EVENT_TEXT_FIELDS[field];
  const text = z.string().trim().max(config.maxLength, t(config.tooLong));
  const schema = z.object({ text: config.required ? text.min(1, t(config.required)) : text });
  const form = useForm<EditEventTextValues>({
    resolver: zodResolver(schema),
    defaultValues: { text: initialText },
    mode: "onTouched",
  });
  const { reset } = form;

  useEffect(() => {
    reset({ text: initialText }, { keepDirtyValues: true });
  }, [initialText, reset]);

  const onSubmit = () =>
    form.handleSubmit(async ({ text: next }) => {
      if (next === initialText) {
        reset({ text: next });
        onSuccess();
        return;
      }
      if (!start()) return;
      form.clearErrors("root");
      try {
        await mutation.mutateAsync(config.payload(next));
        reset({ text: next });
        onSuccess();
      } catch (error) {
        if (offerSignInAgain(error)) return;
        form.setError("root.server", { message: getErrorMessage(error, t(config.failed)) });
      } finally {
        finish();
      }
    })();

  return { form, onSubmit };
};
