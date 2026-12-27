import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { priorityLabels, statusLabels, statusTones } from "@/features/work/describe-issue";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";

export const StatusBadge = ({ status }: { status: IssueStatus }) => (
  <Badge tone={statusTones[status]}>{statusLabels[status]}</Badge>
);

const bars = { HIGH: 3, MEDIUM: 2, LOW: 1, NONE: 0 };

/** Says its name to a screen reader, unless the word stands next to it. */
export const PriorityIcon = ({ priority, isNamed = false }: { priority: IssuePriority; isNamed?: boolean }) => (
  <svg
    {...(isNamed
      ? { "aria-hidden": true }
      : { role: "img", "aria-label": priority === "NONE" ? "No priority" : `${priorityLabels[priority]} priority` })}
    width="16"
    height="16"
    viewBox="0 0 16 16"
    className="flex-none"
  >
    {priority === "URGENT" ? (
      <>
        <rect x="1" y="1" width="14" height="14" rx="3" className="fill-red-900" />
        <path d="M8 4v5M8 11.5v.01" strokeWidth="2" strokeLinecap="round" className="stroke-background" />
      </>
    ) : (
      [0, 1, 2].map((bar) => (
        <rect
          key={bar}
          x={2 + bar * 4.5}
          y={10 - bar * 3.5}
          width="3"
          height={4 + bar * 3.5}
          rx="1"
          className={bar < bars[priority] ? "fill-gray-1000" : "fill-gray-500"}
        />
      ))
    )}
  </svg>
);

export type MemberLook = { name: string; kind: "PERSON" | "AGENT" };

export const MemberName = ({ member, none = "Unassigned" }: { member: MemberLook | null; none?: string }) =>
  member ? (
    <span className="inline-flex max-w-full items-center gap-2">
      <Avatar name={member.name} isAgent={member.kind === "AGENT"} />
      <span className="min-w-0 wrap-anywhere">{member.name}</span>
    </span>
  ) : (
    <span className="text-gray-900">{none}</span>
  );

export const IssueKey = ({ children }: { children: string }) => (
  <span className="font-mono text-[13px] whitespace-nowrap text-gray-900">{children}</span>
);
