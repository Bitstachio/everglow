"use client";

import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import type { EditableIssue, Field } from "@/features/work/editable-issue";
import type { FormChoices, IssueForm } from "@/features/work/issue-form";
import { RefusalDialog } from "@/features/work/refusal-dialog";
import { useIssueChanges } from "@/features/work/use-issue-changes";

const fieldLabels: Record<Field, string> = {
  title: "Title",
  description: "Description",
  status: "Status",
  priority: "Priority",
  typeId: "Type",
  areaId: "Area",
  projectId: "Project",
  assigneeId: "Assignee",
  labelIds: "Labels",
  parent: "Parent",
  blockedBy: "Blockers",
};

type Changes = Omit<ReturnType<typeof useIssueChanges>, "refused" | "forgetRefused">;

const Page = createContext<(Changes & { choices: FormChoices; memberId: string }) | null>(null);
const Issue = createContext<EditableIssue | null>(null);

/** How to change any issue on this page, what there is to choose from, and who is looking. */
export const useIssuePage = () => {
  const page = useContext(Page);
  if (!page) throw new Error("useIssuePage needs an IssuesEditor around it");
  return page;
};

/** The issue of the IssueEditor around it, and how to change it. */
export const useIssueEditor = () => {
  const { read, change, now, refuse } = useIssuePage();
  const page = useContext(Issue);
  // The page can be drawn again while a menu is open, with a value that someone else chose. Who picks something then
  // looked at the menu, and mustn't replace that without knowing.
  const seen = useRef<Partial<IssueForm>>({});
  if (!page) throw new Error("useIssueEditor needs an IssueEditor around it");
  const current = read(page);
  const seenOf = <F extends Field>(field: F): IssueForm[F] => seen.current[field] ?? current.form[field];

  return {
    ...current,
    now: <F extends Field>(field: F) => now(page, field),
    /** Resolves once it is clear whether it was saved. */
    change: <F extends Field>(field: F, value: IssueForm[F], from?: IssueForm[F]) => change(page, field, value, from),
    /** Call it when a menu for this value opens. */
    look: (field: Field) => {
      seen.current = { ...seen.current, [field]: current.form[field] };
    },
    seenOf,
    /** Changes what was there when the menu opened. */
    pick: async <F extends Field>(field: F, next: (seen: IssueForm[F]) => IssueForm[F]) => {
      const from = seenOf(field);
      const value = next(from);
      seen.current = { ...seen.current, [field]: value };
      // A refusal says what is there now, so that is what they have seen.
      if (!(await change(page, field, value, from))) seen.current = { ...seen.current, [field]: undefined };
    },
    refuse: (field: Field) => refuse(page, field),
  };
};

type IssuesEditorProps = {
  choices: FormChoices;
  /** The person who is looking. */
  memberId: string;
  /**
   * This page was only drawn again because something on it was changed. What is there then stays, also an issue that now
   * belongs further up, to another group or not under the filters: a row that jumps away can't be put right after a
   * wrong pick. Left out where the new page should show.
   */
  isAfterAction?: boolean;
  children: ReactNode;
};

/** What was drawn last for any other reason than a change. */
const useKept = (children: ReactNode, isAfterAction: boolean) => {
  const [kept, setKept] = useState(children);
  if (!isAfterAction && kept !== children) setKept(children);
  return isAfterAction ? kept : children;
};

/**
 * Around everything on a page that changes issues, with an IssueEditor for each. All of it goes through one queue, so
 * that two quick changes never refuse each other. Says why a change didn't happen.
 */
export const IssuesEditor = ({ choices, memberId, isAfterAction = false, children }: IssuesEditorProps) => {
  const { refused, forgetRefused, ...changes } = useIssueChanges();
  const shown = useKept(children, isAfterAction);

  return (
    <Page value={{ ...changes, choices, memberId }}>
      {shown}
      {refused && (
        <RefusalDialog
          // One closes and the next one opens, with the focus where it belongs.
          key={refused.issues.join() + refused.fields.join()}
          title={`${refused.fields.map((field) => fieldLabels[field]).join(" and ")} ${refused.refusal.isUncertain ? "May Not Have Changed" : "Not Changed"}`}
          about={refused.issues.join(", ")}
          refusal={refused.refusal}
          onClose={forgetRefused}
        />
      )}
    </Page>
  );
};

/** Everything in here is about this issue: a page, a row or a card. */
export const IssueEditor = ({ issue, children }: { issue: EditableIssue; children: ReactNode }) => {
  const { see } = useIssuePage();
  useEffect(() => see(issue), [see, issue]);
  return <Issue value={issue}>{children}</Issue>;
};
