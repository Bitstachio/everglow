"use client";

import { type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from "react";
import { useIssueEditor } from "@/features/work/issue-editor";
import { cleanTitle, isVisible, MAX_TITLE } from "@/features/work/title";
import { useDraft, useIsReady } from "@/lib/use-draft";

/** The same letters in the same place, so that nothing moves when the title turns into a field. */
const look = "-mx-2 -my-1 rounded-control px-2 py-1 text-left tracking-[inherit] wrap-anywhere";

/** Which letter was pressed. A press with a key or by a screen reader has no place, and goes to the end. */
const letterAt = ({ detail, clientX, clientY, currentTarget }: MouseEvent<HTMLElement>) => {
  const words = currentTarget.firstChild;
  const caret = detail > 0 ? document.caretPositionFromPoint?.(clientX, clientY) : null;
  return caret && caret.offsetNode === words ? caret.offset : (words?.textContent?.length ?? 0);
};

type IssueTitleProps = {
  /** Whose draft it is. */
  memberId: string;
};

/** The title, to be changed where it stands: Enter or a press elsewhere saves it, Escape leaves it as it was. */
export const IssueTitle = ({ memberId }: IssueTitleProps) => {
  const { issue, form, change, now } = useIssueEditor();
  const id = useId();
  const isReady = useIsReady();
  // Kept until it is saved, so that an outage or a refusal doesn't lose it. With the title it was written over: by the
  // time it is sent someone else may have changed that, and they mustn't be overwritten without a word.
  const [draft, setDraft] = useDraft(`${memberId}:title:${issue.key}`, { from: "", text: "" });
  const text = draft?.text ?? form.title;
  const [isOpen, setIsOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isEmpty, setIsEmpty] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Whether the focus goes back to the title. Not after a press elsewhere. */
  const isGivingBack = useRef(false);
  /** Where to go on writing: at the letter that was pressed. Nothing is selected, so one key never replaces it all. */
  const start = useRef(0);
  const isEditing = isOpen || (!isSending && draft !== null && text !== form.title);

  useEffect(() => {
    if (isOpen) {
      field.current?.focus();
      field.current?.setSelectionRange(start.current, start.current);
    } else if (isGivingBack.current) button.current?.focus();
    isGivingBack.current = false;
  }, [isOpen]);

  const close = () => {
    setDraft(null);
    setIsEmpty(false);
    setIsOpen(false);
  };

  const save = async () => {
    const title = cleanTitle(text);
    // Someone only looked. A title from another way in can have two spaces in a row, and stays as it is too.
    if (title === cleanTitle(draft?.from ?? form.title)) return close();
    if (!isVisible(title)) return setIsEmpty(true);
    setIsEmpty(false);
    setIsOpen(false);
    setIsSending(true);
    const isSaved = await change("title", title, draft?.from);
    setIsSending(false);
    // What was typed comes back with the field, behind the dialog that says why it wasn't saved.
    // It has been said what the title is now, so the next try may replace that.
    setDraft(isSaved ? null : { from: now("title"), text });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Enter also ends a word being composed, such as in Japanese.
    if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    isGivingBack.current = true;
    if (event.key === "Enter") void save();
    else close();
  };

  if (!isEditing) {
    return (
      <button
        ref={button}
        type="button"
        onClick={(event) => {
          start.current = letterAt(event);
          setIsOpen(isReady);
        }}
        aria-describedby={`${id}-help`}
        className={`${look} cursor-text select-text hover:bg-gray-100`}
      >
        {form.title}
        <span id={`${id}-help`} hidden>
          Edit Title
        </span>
      </button>
    );
  }

  return (
    <>
      <textarea
        ref={field}
        aria-label="Title"
        aria-invalid={isEmpty || undefined}
        aria-describedby={isEmpty ? `${id}-error` : undefined}
        rows={1}
        maxLength={MAX_TITLE}
        enterKeyHint="done"
        value={text}
        onChange={({ target }) => {
          setIsEmpty(false);
          setIsOpen(true);
          setDraft({ from: draft?.from ?? form.title, text: target.value });
        }}
        onKeyDown={onKeyDown}
        // An empty title can't be saved, and someone who left didn't mean to be held up by it.
        onBlur={() => isOpen && (isVisible(text) ? void save() : close())}
        className={`${look} block field-sizing-content w-[calc(100%+1rem)] resize-none bg-background text-gray-1000`}
      />
      {isEmpty && (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1.5 text-[13px] leading-4.5 font-normal tracking-normal text-red-900"
        >
          Write a title of 1 to 200 characters.
        </p>
      )}
    </>
  );
};
