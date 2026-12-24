"use client";

import { useSearchParams } from "next/navigation";
import { BoardSkeleton } from "@/features/work/board-skeleton";
import { IssueListSkeleton } from "@/features/work/issue-list-skeleton";
import { type Layout, readIssueView } from "@/features/work/issue-view";
import { IssuesFrame, MenusSkeleton } from "@/features/work/issues-frame";

const Issues = { list: IssueListSkeleton, board: BoardSkeleton };

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const IssuesLoading = ({ layout }: { layout: Layout }) => {
  const params = useSearchParams();
  const view = readIssueView({ ...Object.fromEntries(params), after: params.getAll("after") }, layout);
  const Skeleton = Issues[layout];

  return (
    <IssuesFrame view={view} menus={<MenusSkeleton />}>
      <Skeleton />
    </IssuesFrame>
  );
};
