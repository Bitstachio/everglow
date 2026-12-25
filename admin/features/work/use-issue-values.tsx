import type { PickMenuProps } from "@/components/ui/pick-menu";
import { Tag } from "@/components/ui/tag";
import { priorityLabels, statusLabels } from "@/features/work/describe-issue";
import { choicesFor, type Field } from "@/features/work/editable-issue";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import { useIssueEditor, useIssuePage } from "@/features/work/issue-editor";
import type { IssueForm } from "@/features/work/issue-form";
import { MemberName, StatusBadge } from "@/features/work/issue-marks";
import {
  assigneeOptions,
  PriorityName,
  priorityOptions,
  statusOptions,
  toOptions,
} from "@/features/work/issue-options";

/** Nothing chosen yet, said as something to do. */
export const Empty = ({ children }: { children: string }) => <span className="text-gray-900">{children}</span>;

/** Puts a value in a list, or takes it out. */
export const toggle = (list: string[], value: string) =>
  list.includes(value) ? list.filter((other) => other !== value) : [...list, value];

type Value = Omit<PickMenuProps, "className">;
export type SimpleValue = "status" | "priority" | "assignee" | "project" | "type" | "area" | "labels";

/** Each simple value of an issue, ready for a PickMenu: what it is, what else it could be, and how to change it. */
export const useIssueValues = () => {
  const { issue, form, look, pick } = useIssueEditor();
  const { choices, memberId } = useIssuePage();
  const all = choicesFor(issue, choices);
  const nameIn = (rows: { id: string; name: string }[], id: string) => rows.find((row) => row.id === id)?.name ?? "";
  const type = nameIn(all.types, form.typeId);
  const area = nameIn(all.areas, form.areaId);
  const project = nameIn(all.projects, form.projectId);
  const assignee = all.members.find(({ id }) => id === form.assigneeId) ?? null;
  const labels = all.labels.filter(({ id }) => form.labelIds.includes(id));

  /** `next` makes the new value of what was picked and of what was there when the menu opened. */
  const menu = <F extends Field>(field: F, next: (picked: string, seen: IssueForm[F]) => IssueForm[F]) => ({
    onOpening: () => look(field),
    onPick: (picked: string) => void pick(field, (seen) => next(picked, seen)),
  });

  const values: Record<SimpleValue, Value> = {
    status: {
      label: "Status",
      value: statusLabels[form.status],
      options: statusOptions,
      chosen: [form.status],
      ...menu("status", (status) => status as IssueStatus),
      children: <StatusBadge status={form.status} />,
    },
    priority: {
      label: "Priority",
      value: priorityLabels[form.priority],
      options: priorityOptions,
      chosen: [form.priority],
      ...menu("priority", (priority) => priority as IssuePriority),
      children: <PriorityName priority={form.priority} />,
    },
    assignee: {
      label: "Assignee",
      value: assignee?.name ?? "Assign…",
      options: assigneeOptions(all.members, memberId),
      chosen: [form.assigneeId],
      ...menu("assigneeId", (id) => id),
      hint: "Search People",
      children: <MemberName member={assignee} none="Assign…" />,
    },
    project: {
      label: "Project",
      value: project || "Set Project",
      options: [{ value: "", label: "No Project" }, ...toOptions(all.projects)],
      chosen: [form.projectId],
      ...menu("projectId", (id) => id),
      hint: "Search Projects",
      children: project ? <span className="min-w-0 wrap-anywhere">{project}</span> : <Empty>Set Project</Empty>,
    },
    type: {
      label: "Type",
      value: type,
      options: toOptions(all.types),
      chosen: [form.typeId],
      ...menu("typeId", (id) => id),
      children: <Tag>{type}</Tag>,
    },
    area: {
      label: "Area",
      value: area,
      options: toOptions(all.areas),
      chosen: [form.areaId],
      ...menu("areaId", (id) => id),
      children: <Tag>{area}</Tag>,
    },
    labels: {
      label: "Labels",
      value: labels.map(({ name }) => name).join(", ") || "Add Label",
      options: toOptions(all.labels),
      chosen: form.labelIds,
      isMultiple: true,
      ...menu("labelIds", (id, labelIds) => toggle(labelIds, id)),
      children: labels.length ? (
        <span className="flex flex-wrap gap-1">
          {labels.map(({ id, name }) => (
            <Tag key={id}>{name}</Tag>
          ))}
        </span>
      ) : (
        <Empty>Add Label</Empty>
      ),
    },
  };

  return { values, form, assignee, hasLabels: labels.length > 0 };
};
