"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { MarkdownEditor } from "@/components/editor/markdown-editor";
import type { Suggestion } from "@/components/editor/suggest";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Note } from "@/components/ui/note";
import { changeComment, removeComment } from "@/features/work/actions";
import { MAX_COMMENT, newCommentDraft } from "@/features/work/comment-form";
import { useSayDone } from "@/features/work/done-card";
import { EditForm } from "@/features/work/edit-form";
import { helpFor, NO_ANSWER, titleFor } from "@/features/work/refusals";
import { useAnswer, useFocusOnRefusal } from "@/features/work/use-answer";
import { whyNoAnswer } from "@/lib/no-answer";
import { useDraft } from "@/lib/use-draft";

/** How a comment begins, to tell it from the others. */
const beginningOf = (body: string) => {
  const text = body.trim();
  const start = [...(text.split(/[\r\n]/, 1)[0] ?? "")].slice(0, 80).join("");
  return start === text ? text : `${start}…`;
};

type OwnCommentProps = {
  comment: { id: string; version: number; body: string };
  /** "Your comment", or "Claude’s comment for you". */
  whose: string;
  issueKey: string;
  people: Suggestion[];
  /** Whose draft it is. */
  memberId: string;
  /** Who wrote it and when. */
  header: ReactNode;
  /** The comment as it is shown. */
  children: ReactNode;
};

/** A comment this person may change: one they wrote, or one an agent wrote for them. */
export const OwnComment = ({ comment, whose, issueKey, people, memberId, header, children }: OwnCommentProps) => {
  const router = useRouter();
  const theirsId = useId();
  const [draft, setDraft, readDraft] = useDraft(`${memberId}:edit-comment:${comment.id}`, { version: 1, body: "" });
  const [, setNewComment, readNewComment] = useDraft(newCommentDraft(memberId, issueKey), "");
  const [isOpen, setIsOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const { isBusy, refusal, send, forget } = useAnswer();
  const form = useFocusOnRefusal(refusal);
  const sayDone = useSayDone();
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const about = `${whose} on ${issueKey}: “${beginningOf(comment.body)}”`;
  const body = draft?.body ?? comment.body;
  const hasDraft = draft !== null && draft.body !== comment.body;
  const editLabel = hasDraft ? "Continue Editing" : "Edit";
  /** Changed in another tab, or by an agent for this person. Shown before it can be replaced. */
  const isNewer = refusal !== null && draft !== null && comment.version > draft.version && comment.body !== draft.body;

  useEffect(() => {
    if (isOpen) form.current?.querySelector("textarea")?.focus();
    else if (wasOpen.current) button.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen, form]);

  const close = () => {
    setDraft(null);
    forget();
    setIsOpen(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!hasDraft) return close();
    sayDone(null);
    const version = isNewer ? comment.version : draft.version;
    const answer = await send(() => changeComment({ id: comment.id, version }, body));
    if (!answer) return;
    // Someone can go on typing until the answer is here.
    const typed = readDraft()?.body ?? body;
    if (!answer.refusal) {
      if (typed !== body) {
        setDraft({ version: answer.saved, body: typed });
        return sayDone("Comment changed, without what you typed since", { isTyping: true });
      }
      close();
      sayDone("Comment changed");
    } else if (answer.refusal.isGone) {
      // It leaves the page, and what was typed would leave with it.
      const newComment = readNewComment();
      setNewComment(newComment ? `${newComment}\n\n${typed}` : typed);
      setDraft(null);
      sayDone("That comment was deleted meanwhile. Your text is in the new comment below.");
      router.refresh();
      // A page older than the server would load again in full, before anyone read why.
    } else if (answer.refusal.next === "reload" && answer.refusal !== NO_ANSWER["new-version"]) {
      setDraft({ version, body: typed });
      router.refresh();
    }
  };

  const remove = async () => {
    sayDone(null);
    const answer = await removeComment({ id: comment.id, version: comment.version }).catch((error: unknown) => ({
      refusal: NO_ANSWER[whyNoAnswer(error)],
    }));
    if (answer.refusal) return answer.refusal;
    setDraft(null);
    sayDone("Comment deleted");
    return null;
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {header}
        {!isOpen && (
          <div className="flex gap-1">
            <Button ref={button} variant="tertiary" aria-label={`${editLabel} Comment`} onClick={() => setIsOpen(true)}>
              {editLabel}
            </Button>
            <Button variant="tertiary" aria-label="Delete Comment" onClick={() => setIsDeleting(true)}>
              Delete
            </Button>
          </div>
        )}
      </div>
      {isOpen ? (
        <EditForm
          ref={form}
          about={about}
          className="flex flex-col gap-3"
          isBusy={isBusy}
          hasDraft={hasDraft}
          onSubmit={submit}
          onCancel={close}
        >
          <MarkdownEditor
            label="Your Comment"
            isLabelHidden
            rows={3}
            maxLength={MAX_COMMENT}
            value={body}
            onChange={(value) => setDraft({ version: draft?.version ?? comment.version, body: value })}
            people={people}
            error={helpFor(refusal, "body")}
          />
          {refusal && (
            <Note
              tone={isNewer ? "amber" : "red"}
              role="alert"
              title={isNewer ? "Not Saved Yet" : titleFor(refusal, "Saved")}
            >
              {isNewer
                ? "This comment was changed after you opened it. Your text is still here. Save again to put it in place of the newer one."
                : refusal.message}
            </Note>
          )}
          {isNewer && (
            <div className="flex flex-col gap-1.5 text-sm">
              <label htmlFor={theirsId} className="font-medium">
                Newer Comment
              </label>
              <textarea
                id={theirsId}
                readOnly
                rows={4}
                value={comment.body}
                className="block w-full resize-y rounded-table border border-gray-400 bg-background-subtle p-4"
              />
            </div>
          )}
        </EditForm>
      ) : (
        <div className="sm:pl-8">{children}</div>
      )}
      {isDeleting && (
        <ConfirmDialog
          title="Delete Comment"
          about={about}
          finalWord={null}
          action="Delete Comment"
          variant="error"
          onConfirm={remove}
          onClose={() => setIsDeleting(false)}
        >
          <p>
            Its text is deleted for everyone. This can’t be undone. The activity still says that there was a comment.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};
