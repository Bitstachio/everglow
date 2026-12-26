import { zodResolver } from "@hookform/resolvers/zod";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
import { randomUuid } from "@/lib/uuid";
import type { TFunction } from "i18next";
import { useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useCreateEventMutation } from "../api/mutations";
import { calendarDateString, defaultEventDate, deviceTimeZone } from "../lib/new-event";
import { createAnswered, createRefused, createSent, isRefusal, unansweredKey } from "../lib/unanswered-creates";
import type { EventResponseDto, NewEventResponseDto } from "../types";

const makeNewEventSchema = (t: TFunction<"create">) =>
  z.object({
    title: z.string().trim().min(1, t("validation.nameRequired")).max(100, t("validation.nameTooLong")),
    description: z.string().trim().max(255, t("validation.lineTooLong")),
    date: z.date(),
    /** The film the organizer picked from the plan's `galleryWindowOptions`; null keeps the plan's default. */
    galleryWindowDays: z.number().int().positive().nullable(),
  });

export type NewEventValues = z.infer<ReturnType<typeof makeNewEventSchema>>;

type UseNewEventFormParams = {
  /** What the API offers a new roll (`GET /users/me/limits`); undefined until it has loaded. */
  newEvent: NewEventResponseDto | undefined;
  /** Runs once the roll exists, before the form stops submitting; it must not throw. */
  onCreated: (event: EventResponseDto) => void | Promise<void>;
  /** The account is already running as many rolls as its plan allows (04.8). */
  onLimitReached?: () => void;
};

/** 04.1–04.4 The new roll's label, time and film, created on Load the roll. */
export const useNewEventForm = ({ newEvent, onCreated, onLimitReached }: UseNewEventFormParams) => {
  const { t } = useTranslation("create");
  const mutation = useCreateEventMutation();
  const submitting = useRef(false);
  // A create can succeed and its answer get lost. Trying again with the same details repeats its key, so the
  // API answers with the event it already made (docs/event-quotas.md). Other details are another event.
  const requestKeys = useRef(new Map<string, string>());
  const [mayExist, setMayExist] = useState(false);
  const madeEarlier = useRef(false);
  const schema = useMemo(() => makeNewEventSchema(t), [t]);
  const [defaultValues] = useState<NewEventValues>(() => ({
    title: "",
    description: "",
    date: defaultEventDate(),
    galleryWindowDays: null,
  }));
  const form = useForm<NewEventValues>({ resolver: zodResolver(schema), defaultValues, mode: "onTouched" });
  // Until the organizer picks a film, the plan's default is the one chosen. Null on a plan that never closes.
  const film = (picked: number | null) => picked ?? newEvent?.defaultGalleryWindowDays ?? null;

  const onSubmit = () =>
    form.handleSubmit(async ({ title, description, date, galleryWindowDays: picked }) => {
      if (submitting.current) return;
      submitting.current = true;
      form.clearErrors("root");
      try {
        const galleryWindowDays = film(picked);
        const body = {
          title,
          ...(description ? { description } : {}),
          date: calendarDateString(date),
          timezone: deviceTimeZone(),
          ...(galleryWindowDays === null ? {} : { galleryWindowDays }),
        };
        const details = JSON.stringify(body);
        // A key another try of these details still waits on comes first: it may have made the event.
        const requestKey = unansweredKey(details) ?? requestKeys.current.get(details) ?? randomUuid();
        requestKeys.current.set(details, requestKey);
        createSent(details, requestKey);
        setMayExist(true);
        const event = await mutation.mutateAsync({ ...body, requestKey }).catch((error: unknown) => {
          if (getErrorCode(error) === "EVENT_REQUEST_KEY_USED") {
            // The event it made is gone, so the next try is for a new one. A newer key for the same details stays.
            if (requestKeys.current.get(details) === requestKey) requestKeys.current.delete(details);
            createAnswered(details, requestKey);
            madeEarlier.current = true;
          } else if (isRefusal(error)) {
            createRefused(details, requestKey);
          }
          const unanswered = [...requestKeys.current.keys()].some((sent) => unansweredKey(sent) !== undefined);
          setMayExist(unanswered || madeEarlier.current);
          if (!offerSignInAgain(error)) form.setError("root.server", { message: getErrorMessage(error, t("failed")) });
          if (getErrorCode(error) === "ACTIVE_EVENT_LIMIT_REACHED") onLimitReached?.();
          return null;
        });
        if (event) {
          createAnswered(details, requestKey);
          await onCreated(event);
        }
      } finally {
        submitting.current = false;
      }
    })();

  return {
    form,
    onSubmit,
    film,
    /** A try from this form has had no answer, or its event was already made: it can't say nothing was created. */
    mayExist,
  };
};
