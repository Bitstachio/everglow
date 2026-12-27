"use client";

import { useState } from "react";
import { saveIssue } from "@/features/work/actions";
import { nameIssue } from "@/features/work/describe-issue";
import { catchUp, changedFields, type EditableIssue, type EditDraft, rebase } from "@/features/work/editable-issue";
import { type IssueForm, pickInput } from "@/features/work/issue-form";
import { useAnswer } from "@/features/work/use-answer";
import { useDraft } from "@/lib/use-draft";

type IssueEditOptions = {
  issue: EditableIssue;
  /** Names the draft. */
  draftKey: string;
  /** The fields this form is about. */
  fields: (keyof IssueForm)[];
};

/**
 * Edits some fields of an issue. When someone else saved a newer version first, nothing typed is lost: what wasn't
 * touched here becomes what the newer version says, `newer` holds the rest to look at, and saving again replaces it.
 */
export const useIssueEdit = ({ issue, draftKey, fields }: IssueEditOptions) => {
  const [draft, setDraft, readDraft] = useDraft<EditDraft>(draftKey, {
    version: 1,
    base: issue.form,
    mine: issue.form,
  });
  const [isOpen, setIsOpen] = useState(false);
  const [newer, setNewer] = useState<{ issue: EditableIssue; changed: (keyof IssueForm)[] } | null>(null);
  const { isBusy, refusal, send, forget } = useAnswer();

  const current: EditDraft = draft
    ? catchUp(draft, issue)
    : { version: issue.version, base: issue.form, mine: issue.form };
  const pick = (form: IssueForm): Partial<IssueForm> => Object.fromEntries(fields.map((field) => [field, form[field]]));
  const changed = changedFields(pick(current.base), current.mine);

  const close = () => {
    setDraft(null);
    setNewer(null);
    forget();
    setIsOpen(false);
  };

  /** Whether it was saved. The form stays open when more was typed meanwhile. */
  const save = async () => {
    if (!changed.length) {
      close();
      return false;
    }
    const { version, base, mine } = current;
    const answer = await send(async () => {
      const input = pickInput(mine, changed);
      const first = await saveIssue(issue.key, { version, ...input });
      // They changed something else, so both can stay. Only once: after that it is better to say so.
      const isApart = first.refusal && first.newer && !changedFields(pick(base), first.newer.form).length;
      return isApart ? saveIssue(issue.key, { version: first.newer!.version, ...input }) : first;
    });
    if (!answer) return false;
    // Someone can go on typing until the answer is here, and that is in neither version.
    const typed = readDraft()?.mine ?? mine;
    if (!answer.refusal) {
      const { saved } = answer;
      if (!changedFields(pick(mine), typed).length) {
        close();
        return true;
      }
      setNewer(null);
      setDraft({ version: saved.version, base: saved.form, mine: rebase(typed, mine, saved.form) });
      return true;
    }
    if (answer.newer) {
      const { newer: latest } = answer;
      setNewer({ issue: latest, changed: changedFields(base, latest.form) });
      setDraft({ version: latest.version, base: latest.form, mine: rebase(typed, base, latest.form) });
    }
    return false;
  };

  return {
    about: nameIssue({ key: issue.key, title: issue.form.title }),
    form: current.mine,
    change: (part: Partial<IssueForm>) => setDraft({ ...current, mine: { ...current.mine, ...part } }),
    isOpen,
    open: () => setIsOpen(true),
    /** Something was typed earlier and never saved. */
    hasDraft: changed.length > 0,
    close,
    save,
    isBusy,
    refusal,
    newer,
  };
};
