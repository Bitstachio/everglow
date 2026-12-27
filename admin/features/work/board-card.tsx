import Link from "next/link";
import type { DragEvent } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Icon } from "@/components/ui/icon";
import { PickMenu } from "@/components/ui/pick-menu";
import { Popover } from "@/components/ui/popover";
import { Tag } from "@/components/ui/tag";
import { BOARD_STATUSES } from "@/features/work/board-columns";
import { issueHref, statusLabels } from "@/features/work/describe-issue";
import type { IssueStatus } from "@/features/work/generated/enums";
import { useIssueEditor } from "@/features/work/issue-editor";
import { IssueKey, PriorityIcon } from "@/features/work/issue-marks";
import type { IssueSummary } from "@/features/work/list-issues";
import { useIssueValues } from "@/features/work/use-issue-values";

/** The avatar and the icons are small, so each has some room around it to press. */
const small =
  "flex size-8 flex-none cursor-pointer items-center justify-center rounded-control text-gray-900 -outline-offset-2 hover:bg-gray-100 hover:text-gray-1000 pointer-coarse:size-11 [&:has(+:popover-open)]:bg-gray-100";

type BoardCardProps = {
  issue: IssueSummary;
  onMove: (to: IssueStatus, from: IssueStatus) => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
};

/** Inside the IssueEditor of its issue. */
export const BoardCard = ({ issue: { key, title, ...issue }, onMove, onDragStart, onDragEnd }: BoardCardProps) => {
  const { form, look, seenOf } = useIssueEditor();
  const { values, assignee } = useIssueValues();

  return (
    <li
      data-key={key}
      draggable
      onDragStart={(event) => {
        // Someone selects text in a menu of this card.
        if (event.currentTarget.querySelector(":popover-open")) event.preventDefault();
        else onDragStart(event);
      }}
      onDragEnd={onDragEnd}
      className="flex cursor-grab flex-col gap-2.5 rounded-table bg-background p-3 shadow-card"
    >
      <div className="-mx-2 -my-1 flex items-center">
        <PickMenu {...values.priority} label={`${key} Priority`} className={small}>
          <PriorityIcon priority={form.priority} isNamed />
        </PickMenu>
        <span className="flex-1">
          <IssueKey>{key}</IssueKey>
        </span>
        <PickMenu {...values.assignee} label={`${key} Assignee`} className={small}>
          {assignee ? (
            <span title={assignee.name}>
              <Avatar name={assignee.name} isAgent={assignee.kind === "AGENT"} />
            </span>
          ) : (
            <span
              title="Assign…"
              className="flex size-6 items-center justify-center rounded-full border border-dashed border-gray-500"
            >
              <Icon name="add" />
            </span>
          )}
        </PickMenu>
        <Popover
          accessibleName={`Move ${key}`}
          buttonClassName={small}
          label={<Icon name="more" />}
          onOpening={() => look("status")}
        >
          <ul aria-label={`Move ${key} to another status`} className="flex flex-col">
            {BOARD_STATUSES.filter((to) => to !== form.status).map((to) => (
              <li key={to}>
                <button
                  type="button"
                  onClick={() => onMove(to, seenOf("status"))}
                  className="flex min-h-9 w-full cursor-pointer items-center rounded-control px-2.5 py-1.5 text-left -outline-offset-2 hover:bg-gray-100 pointer-coarse:min-h-11"
                >
                  Move to {statusLabels[to]}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      </div>
      <h3 className="font-medium text-pretty wrap-anywhere">
        {/* Not dragged by itself, or the browser would take its address along and leave the card behind. */}
        <Link href={issueHref(key)} prefetch={false} draggable={false} className="hover:underline">
          {title}
        </Link>
      </h3>
      <span className="flex flex-wrap gap-1">
        {[issue.type, issue.area, ...issue.labels].map(({ id, name }) => (
          <Tag key={id}>{name}</Tag>
        ))}
      </span>
      {issue.subIssueProgress.total > 0 && (
        <p className="text-[13px] leading-4.5 text-gray-900">
          {issue.subIssueProgress.done} of {issue.subIssueProgress.total} sub-issues done
        </p>
      )}
    </li>
  );
};
