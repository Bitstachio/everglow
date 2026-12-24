import { type ReactNode, Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import type { Actor } from "@/features/work/access";
import { BoardSkeleton } from "@/features/work/board-skeleton";
import { IssueBoard } from "@/features/work/issue-board";
import { IssueList } from "@/features/work/issue-list";
import { IssueListSkeleton } from "@/features/work/issue-list-skeleton";
import { LoadedMenus } from "@/features/work/issue-menus";
import { issuesHref, type IssueView } from "@/features/work/issue-view";
import { IssuesFrame, MenusSkeleton } from "@/features/work/issues-frame";

type PartProps = { what: string; view: IssueView; fallback: ReactNode; children: ReactNode };

/** A new key for each view, so the old issues never stand under the new filters while it loads. */
const Part = ({ what, view, fallback, children }: PartProps) => (
  <LoadBoundary key={issuesHref(view)} what={what}>
    <Suspense fallback={fallback}>{children}</Suspense>
  </LoadBoundary>
);

/** The issues that the address asks for, as a list or as a board. */
export const IssuesPage = ({ actor, view }: { actor: Actor; view: IssueView }) => {
  const isBoard = view.layout === "board";

  return (
    <IssuesFrame
      view={view}
      menus={
        <Part what="The filters" view={view} fallback={<MenusSkeleton />}>
          <LoadedMenus view={view} actor={actor} />
        </Part>
      }
    >
      <Part what="The issues" view={view} fallback={isBoard ? <BoardSkeleton /> : <IssueListSkeleton />}>
        {isBoard ? <IssueBoard actor={actor} view={view} /> : <IssueList actor={actor} view={view} />}
      </Part>
    </IssuesFrame>
  );
};
