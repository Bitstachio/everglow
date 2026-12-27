import { priorityLabels, statusLabels } from "@/features/work/describe-issue";
import { type FormChoices, type IssueForm, toForm } from "@/features/work/issue-form";
import type { IssueDetails } from "@/features/work/issue-shape";

/** An issue as the browser needs it to edit it, and to say what someone else changed meanwhile. */
export type EditableIssue = {
  key: string;
  version: number;
  form: IssueForm;
  /** The names of what it has. The lists to choose from leave out an archived project or a former teammate. */
  names: Pick<IssueDetails, "type" | "area" | "project" | "assignee" | "labels" | "parent" | "blockedBy">;
};

const named = ({ id, name }: { id: string; name: string }) => ({ id, name });

type Source = Parameters<typeof toForm>[0] & Pick<IssueDetails, "key" | "version">;

export const toEditable = (issue: Source): EditableIssue => ({
  key: issue.key,
  version: issue.version,
  form: toForm(issue),
  names: {
    type: named(issue.type),
    area: named(issue.area),
    project: issue.project && named(issue.project),
    assignee: issue.assignee && { ...issue.assignee },
    labels: issue.labels.map(named),
    parent: issue.parent && { ...issue.parent },
    blockedBy: issue.blockedBy.map((blocker) => ({ ...blocker })),
  },
});

export type RowIssue = Omit<Source, "description" | "parent" | "blockedBy">;

/**
 * An issue as a row or a card shows it. Lists don't load the text or the other issues it names, so those three are
 * empty here: never offer to change them from a row.
 */
export const toEditableRow = (issue: RowIssue): EditableIssue =>
  toEditable({ ...issue, description: "", parent: null, blockedBy: [] });

const withCurrent = <T extends { id: string }>(rows: T[], current: (T | null)[]) => [
  ...rows,
  ...current.filter((row) => row !== null).filter(({ id }) => !rows.some((other) => other.id === id)),
];

/** The lists, with what the issue already has: it may keep that, also when nobody can newly choose it. */
export const choicesFor = ({ names }: EditableIssue, choices: FormChoices): FormChoices => ({
  types: withCurrent(choices.types, [names.type]),
  areas: withCurrent(choices.areas, [names.area]),
  projects: withCurrent(choices.projects, [names.project]),
  members: withCurrent(choices.members, [names.assignee]),
  labels: withCurrent(choices.labels, names.labels),
});

export type Field = keyof IssueForm;

export const isSame = (a: IssueForm[Field], b: IssueForm[Field]) =>
  Array.isArray(a) && Array.isArray(b) ? a.toSorted().join() === b.toSorted().join() : a === b;

/** The fields in which two versions differ. */
export const changedFields = (before: Partial<IssueForm>, after: IssueForm) =>
  (Object.keys(before) as Field[]).filter((field) => !isSame(before[field]!, after[field]));

/** What was changed here stays, and what wasn't becomes what the newer version says. */
export const rebase = <T extends Partial<IssueForm>>(mine: T, base: IssueForm, newer: IssueForm): T => {
  const untouched = (Object.keys(mine) as Field[]).filter((field) => isSame(mine[field]!, base[field]));
  return { ...mine, ...Object.fromEntries(untouched.map((field) => [field, newer[field]])) };
};

/** What someone changed, and the version of the issue they were looking at. */
export type EditDraft = { version: number; base: IssueForm; mine: IssueForm };

/**
 * The page may show a newer version by now, for example after its status was changed right there. The draft moves on to
 * it, unless both changed the same field: then the older version stays, so that the tracker refuses and says so.
 */
export const catchUp = (draft: EditDraft, { version, form }: EditableIssue): EditDraft => {
  if (version <= draft.version) return draft;
  const theirs = changedFields(draft.base, form);
  if (changedFields(draft.base, draft.mine).some((field) => theirs.includes(field))) return draft;
  return { version, base: form, mine: rebase(draft.mine, draft.base, form) };
};

/** "Status is now Done." */
export const describeNewer = (field: Field, { form, names }: EditableIssue): string => {
  switch (field) {
    case "title":
      return `The title is now “${form.title}”.`;
    case "description":
      return "The description was edited.";
    case "status":
      return `Status is now ${statusLabels[form.status]}.`;
    case "priority":
      return `Priority is now ${priorityLabels[form.priority]}.`;
    case "typeId":
      return `Type is now ${names.type.name}.`;
    case "areaId":
      return `Area is now ${names.area.name}.`;
    case "projectId":
      return names.project ? `Project is now ${names.project.name}.` : "It is in no project now.";
    case "assigneeId":
      return names.assignee ? `Assignee is now ${names.assignee.name}.` : "It is unassigned now.";
    case "labelIds":
      return `Labels are now ${names.labels.map(({ name }) => name).join(", ") || "none"}.`;
    case "parent":
      return form.parent ? `Parent issue is now ${form.parent}.` : "It has no parent issue now.";
    case "blockedBy":
      return form.blockedBy ? `Blocked by ${form.blockedBy} now.` : "Nothing blocks it now.";
  }
};
