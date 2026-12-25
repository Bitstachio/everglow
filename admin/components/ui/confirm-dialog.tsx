"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { type LostAnswer, useLostAnswer } from "@/components/ui/lost-answer";
import { Note } from "@/components/ui/note";
import { isSameWord } from "@/lib/confirm-word";

/** Why an action didn't happen, in words for the person who asked for it. */
export type Refusal = {
  message: string;
  /** "retry" when trying again can help, "reload" when the page shows something that is no longer so. */
  next: "retry" | "reload" | "stop";
};

type ConfirmDialogProps = {
  title: string;
  /** Exactly who or what it happens to: a name and @username, or an event's title. */
  about: string;
  /** What will happen and to whom, how to undo it, and the fields it needs. */
  children: ReactNode;
  /** Verb + Noun: what the button does. */
  action: string;
  variant?: "primary" | "error";
  /**
   * For what can't be undone: the word to type before the button works, from confirmWord(). Null for everything else,
   * or people stop reading it.
   */
  finalWord: string | null;
  /** False while a choice inside is still to be made: the button waits for it. */
  isReady?: boolean;
  /** For an action that can be undone, when what it deletes can't. */
  isOnlyDeletionFinal?: boolean;
  /** Does it, with the values of the fields inside. Returns null when it worked, which closes the dialog. */
  onConfirm: (fields: FormData) => Promise<Refusal | null>;
  onClose: () => void;
};

/** The second click of a double click can land on the button of a dialog that the first one opened. */
const DOUBLE_CLICK_MS = 600;

/** Longer than our server waits for Everglow, so this is for when our server can't be heard either. */
export const LONGEST_WAIT_MS = 45_000;

const STILL_UNKNOWN: Refusal = {
  message: "There is still no answer, so this may or may not have happened. Reload to see before you try again.",
  next: "reload",
};

/**
 * Says what an action will do and does it only on a second click. A refusal stays in the dialog, or is said on its own
 * when the page goes away under it.
 */
export const ConfirmDialog = ({
  title,
  about,
  children,
  action,
  variant = "primary",
  finalWord,
  isReady = true,
  isOnlyDeletionFinal = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) => {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const openedAt = useRef(0);
  const tellLost = useLostAnswer();
  const isGone = useRef(false);
  /** The refusal it shows, until someone has closed it. */
  const unread = useRef<LostAnswer | null>(null);
  const [typed, setTyped] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const canConfirm = isReady && (finalWord === null || isSameWord(typed, finalWord));

  useLayoutEffect(() => {
    openedAt.current = Date.now();
    // Opening it gave the focus to the first field, if it has one.
    cancel.current?.focus();
  }, []);

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      // An error page can take the place of the page in the moment the answer comes.
      if (unread.current) tellLost(unread.current);
      unread.current = null;
    };
  }, [tellLost]);

  // The button that was pressed is gone, and the keyboard's place with it.
  useEffect(() => {
    if (refusal && refusal.next !== "retry") cancel.current?.focus();
  }, [refusal]);

  const close = () => {
    unread.current = null;
    onClose();
  };

  const confirm = async () => {
    if (!form.current || isBusy || !canConfirm || Date.now() - openedAt.current < DOUBLE_CLICK_MS) return;
    if (!form.current.reportValidity()) return;
    const fields = new FormData(form.current);
    const page = window.location.href;
    unread.current = null;
    setIsBusy(true);
    setRefusal(null);
    const say = (result: Refusal) => {
      const answer = { action, about, refusal: result, page };
      if (isGone.current) return tellLost(answer);
      unread.current = answer;
      setIsBusy(false);
      setRefusal(result);
    };
    // Nobody can close it until then, so it can't wait for ever. What comes later still counts, and takes its place.
    const timer = setTimeout(() => say(STILL_UNKNOWN), LONGEST_WAIT_MS);
    const result = await onConfirm(fields);
    clearTimeout(timer);
    if (result) return say(result);
    if (isGone.current) return;
    setIsBusy(false);
    close();
  };

  const reload = () => {
    router.refresh();
    close();
  };

  return (
    <Dialog
      title={title}
      about={about}
      onClose={close}
      isBusy={isBusy}
      step={
        finalWord !== null && (
          <TextField
            label={`Type “${finalWord}” to go on`}
            hint="Capitals, spaces and punctuation don’t matter."
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            disabled={isBusy}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        )
      }
      footer={
        <>
          <Button ref={cancel} size="large" onClick={close} disabled={isBusy}>
            {refusal && refusal.next !== "retry" ? "Close" : "Cancel"}
          </Button>
          {refusal?.next === "reload" && (
            <Button size="large" variant="primary" onClick={reload}>
              Reload Page
            </Button>
          )}
          {(!refusal || refusal.next === "retry") && (
            <Button size="large" variant={variant} onClick={confirm} isBusy={isBusy} disabled={!canConfirm}>
              {isBusy ? "Working…" : action}
            </Button>
          )}
        </>
      }
    >
      {/* Only holds the fields. Browsers submit a form for Enter in most kinds of field, and someone may not have looked
          at the button yet: so submitting does nothing, and the button has to be pressed itself. */}
      <form
        ref={form}
        onSubmit={(event) => event.preventDefault()}
        className="flex flex-col gap-4 text-base text-pretty"
      >
        {children}
        {finalWord !== null && <p>{isOnlyDeletionFinal ? "The deletion" : "This"} can’t be undone.</p>}
      </form>
      {refusal && (
        <Note tone="red" role="alert">
          {refusal.message}
        </Note>
      )}
    </Dialog>
  );
};
