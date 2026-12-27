import type { ComponentProps, ReactNode } from "react";
import { StatusBadge } from "@/features/work/issue-marks";
import type { IssueStatus } from "@/features/work/generated/enums";

/** In the order of the work. Issues that were given up are only in the list. */
export const BOARD_STATUSES = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const satisfies IssueStatus[];

/**
 * Scrolls sideways by itself when the screen is too narrow for all columns. The padding leaves room for the focus, and
 * `relative` keeps the texts for screen readers inside, or they would make the whole page as wide as the board.
 */
export const BoardColumns = ({ children }: { children: ReactNode }) => (
  <div className="relative -m-1 overflow-x-auto p-1">
    <div className="grid min-w-[1088px] grid-cols-5 items-start gap-3">{children}</div>
  </div>
);

type BoardColumnProps = { status: IssueStatus; count: ReactNode } & Omit<ComponentProps<"section">, "className">;

export const BoardColumn = ({ status, count, children, ...rest }: BoardColumnProps) => (
  <section
    {...rest}
    className="flex min-w-0 flex-col gap-2 rounded-card bg-background-subtle p-2 data-[over=true]:bg-gray-100 data-[over=true]:outline-2 data-[over=true]:outline-focus"
  >
    <h2 className="flex items-center gap-2 p-1">
      <StatusBadge status={status} /> <span className="text-gray-900 tabular-nums">{count}</span>
    </h2>
    {children}
  </section>
);
