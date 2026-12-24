"use client";

import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { PageLink } from "@/components/ui/button";
import { DoneStatus } from "@/components/ui/done-status";
import { BoardCard } from "@/features/work/board-card";
import { BoardColumn, BoardColumns } from "@/features/work/board-columns";
import { statusLabels } from "@/features/work/describe-issue";
import { type EditableIssue, toEditableRow } from "@/features/work/editable-issue";
import type { IssueStatus } from "@/features/work/generated/enums";
import { IssueEditor, useIssuePage } from "@/features/work/issue-editor";
import type { IssueSummary } from "@/features/work/list-issues";

type Column = {
  status: IssueStatus;
  /** How many there are, also those that aren't shown. */
  count: number;
  issues: IssueSummary[];
  /** The list with all of them. */
  href: string;
};

type Card = { issue: IssueSummary; row: EditableIssue; /** Where it belongs now. */ status: IssueStatus };

/** Inside an IssuesEditor. A moved card goes over at once, and comes back when it is refused. */
export const Board = ({ columns, loadedAt }: { columns: Column[]; loadedAt: ReactNode }) => {
  const { read, change } = useIssuePage();
  const [dragged, setDragged] = useState<Card | null>(null);
  const [over, setOver] = useState<IssueStatus | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const moved = useRef<string | null>(null);

  // A moved card is drawn anew in its other column, and the focus that was on its menu would be lost.
  useEffect(() => {
    if (!moved.current || document.activeElement !== document.body) return;
    board.current?.querySelector<HTMLElement>(`[data-key="${moved.current}"] [aria-label^="Move "]`)?.focus();
  });

  const loaded = columns.map(({ issues, ...column }) => ({
    ...column,
    cards: issues.map((issue): Card => {
      const row = toEditableRow(issue);
      return { issue, row, status: read(row).form.status };
    }),
  }));

  /** What was moved here comes first, as it will when the board is loaded again. */
  const placed = loaded.map(({ cards, ...column }) => {
    const stayed = cards.filter(({ status }) => status === column.status);
    const came = loaded
      .filter(({ status }) => status !== column.status)
      .flatMap((other) => other.cards.filter(({ status }) => status === column.status));
    return { ...column, count: column.count - cards.length + stayed.length + came.length, cards: [...came, ...stayed] };
  });

  /** `from` is where it was when someone took it or opened its menu. */
  const move = async ({ issue: { key }, row, status }: Card, to: IssueStatus, from = status) => {
    if (status === to) return;
    moved.current = key;
    setDone(null);
    if (await change(row, "status", to, from)) setDone(`${key} moved to ${statusLabels[to]}`);
  };

  const stopDragging = () => {
    setDragged(null);
    setOver(null);
  };

  /** Only a card of this board can be dropped, and only on another column. */
  const dropTarget = (status: IssueStatus) => {
    if (!dragged || dragged.status === status) return {};
    return {
      onDragOver: (event: DragEvent) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(status);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        stopDragging();
        void move(dragged, status);
      },
    };
  };

  /** From here on the focus is where someone put it. */
  const forgetMoved = () => {
    moved.current = null;
  };

  return (
    <div ref={board} onPointerDownCapture={forgetMoved} onKeyDownCapture={forgetMoved} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-end gap-x-3">
        <DoneStatus>{done}</DoneStatus>
        {loadedAt}
      </div>
      <BoardColumns>
        {placed.map(({ status, count, cards, href }) => (
          <BoardColumn key={status} status={status} count={count} data-over={over === status} {...dropTarget(status)}>
            {cards.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {cards.map((card) => (
                  <IssueEditor key={card.issue.key} issue={card.row}>
                    <BoardCard
                      issue={card.issue}
                      onMove={(to, from) => void move(card, to, from)}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", card.issue.key);
                        setDragged(card);
                      }}
                      onDragEnd={stopDragging}
                    />
                  </IssueEditor>
                ))}
              </ul>
            ) : (
              <p className="px-1 pb-1 text-gray-900">No issues</p>
            )}
            {count > cards.length && (
              <PageLink variant="tertiary" href={href}>
                Show {count - cards.length} More <span className="sr-only">in {statusLabels[status]}</span>
              </PageLink>
            )}
          </BoardColumn>
        ))}
      </BoardColumns>
    </div>
  );
};
