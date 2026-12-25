"use client";

import { useEffect, useRef, useState } from "react";
import type { Refusal } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { NO_ANSWER } from "@/features/changes/refusals";
import { whyNoAnswer } from "@/lib/no-answer";

/** Which dialog is open, and what to say once its change is made. For the buttons that belong together. */
export const useChange = <Asking>() => {
  const toast = useToast();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [isDone, setIsDone] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The button that had the focus can be gone, such as End Review.
    if (isDone && !asking) place.current?.focus();
  }, [isDone, asking]);

  return {
    asking,
    /** For ChangeNote. */
    note,
    /** What gets the focus after a change. Without one, it goes back to the button, which then has to stay. */
    place,
    ask: (next: Asking) => {
      setIsDone(false);
      setNote(null);
      setAsking(() => next);
    },
    close: () => setAsking(null),
    /**
     * Waits for the change and says `message` in a toast when it worked. `lasting` stays on the page: for a change that
     * the page doesn't show otherwise. For a dialog's onConfirm.
     */
    finish: async (change: Promise<Refusal | null>, message: string, lasting: string | null = null) => {
      // The browser can lose the answer on the way, after the change was made.
      const refusal = await change.catch((error: unknown) => NO_ANSWER[whyNoAnswer(error)]);
      if (refusal) return refusal;
      toast({ message });
      setNote(lasting);
      setIsDone(true);
      return null;
    },
  };
};
