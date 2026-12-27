"use client";

import { useEffect, useRef, useState } from "react";
import type { Answer } from "@/features/work/actions";
import { NO_ANSWER, type Refusal } from "@/features/work/refusals";
import { whyNoAnswer } from "@/lib/no-answer";

/** Sends one change at a time and keeps the refusal, if there is one, for the form to show. */
export const useAnswer = () => {
  const [isBusy, setIsBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const isSending = useRef(false);

  const send = async <T>(change: () => Promise<Answer<T>>): Promise<Answer<T> | null> => {
    // Two presses can come before the button is drawn as busy.
    if (isSending.current) return null;
    isSending.current = true;
    setIsBusy(true);
    setRefusal(null);
    // The browser can lose the answer on the way, after the change was made.
    const answer = await change().catch((error: unknown): Answer<T> => ({ refusal: NO_ANSWER[whyNoAnswer(error)] }));
    isSending.current = false;
    setIsBusy(false);
    if (answer.refusal) setRefusal(answer.refusal);
    return answer;
  };

  return { isBusy, refusal, send, forget: () => setRefusal(null) };
};

/** Takes someone to the first field that was refused. */
export const useFocusOnRefusal = (refusal: Refusal | null) => {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (refusal?.fields.length) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [refusal]);
  return form;
};
