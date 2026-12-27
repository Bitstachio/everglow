"use client";

import type { ReactNode } from "react";
import { MarkdownEditor } from "@/components/editor/markdown-editor";
import type { Suggestion } from "@/components/editor/suggest";
import { EditCard } from "@/features/work/edit-card";
import { useIssueEditor } from "@/features/work/issue-editor";
import type { IssueForm } from "@/features/work/issue-form";
import { helpFor } from "@/features/work/refusals";
import { DrawnDescription } from "@/features/work/tick-box";
import { useIssueEdit } from "@/features/work/use-issue-edit";

const FIELDS: (keyof IssueForm)[] = ["description"];

type IssueTextCardProps = {
  people: Suggestion[];
  /** Whose draft it is. */
  memberId: string;
  /** The description that `children` was made from. */
  drawn: string;
  /** The description as it is shown. */
  children: ReactNode;
};

export const IssueTextCard = ({ people, memberId, drawn, children }: IssueTextCardProps) => {
  const { issue, form } = useIssueEditor();
  // From what is shown, which may have a box that was ticked just now and is still being saved.
  const edit = useIssueEdit({ issue: { ...issue, form }, draftKey: `${memberId}:text:${issue.key}`, fields: FIELDS });

  return (
    <EditCard title="Description" edit={edit} view={<DrawnDescription value={drawn}>{children}</DrawnDescription>}>
      <MarkdownEditor
        label="Description"
        isLabelHidden
        rows={8}
        maxLength={50_000}
        value={edit.form.description}
        onChange={(description) => edit.change({ description })}
        people={people}
        error={helpFor(edit.refusal, "description")}
      />
    </EditCard>
  );
};
