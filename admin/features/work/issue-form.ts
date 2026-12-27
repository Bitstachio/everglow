import type { Choices } from "@/features/work/choices";
import type { CreateIssueInput } from "@/features/work/create-issue";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import type { IssueDetails } from "@/features/work/issue-shape";

/** An issue as a form holds it: "" is nobody or nothing, and other issues are keys someone can type. */
export type IssueForm = {
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  typeId: string;
  areaId: string;
  projectId: string;
  assigneeId: string;
  labelIds: string[];
  parent: string;
  blockedBy: string;
};

export const emptyForm: IssueForm = {
  title: "",
  description: "",
  status: "BACKLOG",
  priority: "NONE",
  typeId: "",
  areaId: "",
  projectId: "",
  assigneeId: "",
  labelIds: [],
  parent: "",
  blockedBy: "",
};

type FormSource = Pick<
  IssueDetails,
  | "title"
  | "description"
  | "status"
  | "priority"
  | "type"
  | "area"
  | "project"
  | "assignee"
  | "labels"
  | "parent"
  | "blockedBy"
>;

export const toForm = (issue: FormSource): IssueForm => ({
  title: issue.title,
  description: issue.description,
  status: issue.status,
  priority: issue.priority,
  typeId: issue.type.id,
  areaId: issue.area.id,
  projectId: issue.project?.id ?? "",
  assigneeId: issue.assignee?.id ?? "",
  labelIds: issue.labels.map(({ id }) => id),
  parent: issue.parent?.key ?? "",
  blockedBy: joinKeys(issue.blockedBy.map(({ key }) => key)),
});

/** One order for the same issues, so that two lists can be compared. */
export const joinKeys = (keys: string[]) =>
  keys.toSorted((a, b) => a.localeCompare(b, "en", { numeric: true })).join(", ");

export const readKeys = (text: string) => text.split(/[\s,;]+/).filter(Boolean);

type IssueInput = Required<CreateIssueInput>;

/** What the tracker takes. Whether the values are allowed is for the tracker to say. */
export const toInput = (form: IssueForm): IssueInput => {
  const { parent, blockedBy, projectId, assigneeId, ...same } = form;
  return {
    ...same,
    projectId: projectId || null,
    assigneeId: assigneeId || null,
    parentKey: parent.trim() || null,
    blockedByKeys: readKeys(blockedBy),
  };
};

const inputNames = { parent: "parentKey", blockedBy: "blockedByKeys" } as const;

/** Only these fields, so that saving one card never touches what another card shows. */
export const pickInput = (form: IssueForm, fields: (keyof IssueForm)[]): Partial<IssueInput> => {
  const input = toInput(form);
  const names = fields.map((field) => (field === "parent" || field === "blockedBy" ? inputNames[field] : field));
  return Object.fromEntries(names.map((name) => [name, input[name]]));
};

/** What the lists of a form offer. */
export type FormChoices = Pick<Choices, "types" | "areas" | "labels" | "projects" | "members">;
