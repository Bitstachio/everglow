import type { PickOption } from "@/components/ui/pick-list";
import { priorityLabels, statusLabels } from "@/features/work/describe-issue";
import type { Unfit } from "@/features/work/find-to-link";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import type { FormChoices } from "@/features/work/issue-form";
import { IssueKey, MemberName, PriorityIcon, StatusBadge } from "@/features/work/issue-marks";
import type { IssueLink } from "@/features/work/issue-shape";

/** What the menus of an issue offer, wherever they are. */

export const PriorityName = ({ priority }: { priority: IssuePriority }) => (
  <span className="inline-flex items-center gap-2 align-bottom">
    <PriorityIcon priority={priority} isNamed />
    {priorityLabels[priority]}
  </span>
);

export const statusOptions: PickOption[] = (Object.keys(statusLabels) as IssueStatus[]).map((status) => ({
  value: status,
  label: statusLabels[status],
  look: <StatusBadge status={status} />,
}));

export const priorityOptions: PickOption[] = (Object.keys(priorityLabels) as IssuePriority[]).map((priority) => ({
  value: priority,
  label: priorityLabels[priority],
  look: <PriorityName priority={priority} />,
}));

export const toOptions = (rows: { id: string; name: string }[]): PickOption[] =>
  rows.map(({ id, name }) => ({ value: id, label: name }));

/** Yourself first: most people assign what they are about to do. */
export const assigneeOptions = (members: FormChoices["members"], memberId: string): PickOption[] => [
  { value: "", label: "Unassigned" },
  ...members
    .toSorted((a, b) => Number(b.id === memberId) - Number(a.id === memberId))
    .map((member) => {
      const you = member.id === memberId ? " (You)" : "";
      return {
        value: member.id,
        label: member.name + you,
        look: (
          <span className="flex items-center gap-1">
            <MemberName member={member} />
            {you}
          </span>
        ),
      };
    }),
];

/** An issue that was asked for by its key and can't be chosen. */
export const unfitOption = ({ key, title, reason }: Unfit): PickOption => ({
  value: key,
  label: title === null ? key : `${key} ${title}`,
  look: (
    <span className="block">
      <IssueKey>{key}</IssueKey> {title}
    </span>
  ),
  cannot: reason,
});

export const linkOption = ({ key, title, status }: IssueLink): PickOption => ({
  value: key,
  label: `${key} ${title}`,
  look: (
    <span className="flex flex-col items-start gap-1">
      <span>
        <IssueKey>{key}</IssueKey> {title}
      </span>
      <StatusBadge status={status} />
    </span>
  ),
});
