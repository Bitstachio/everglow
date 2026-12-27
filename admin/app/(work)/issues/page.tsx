import type { Metadata } from "next";
import { readIssueView } from "@/features/work/issue-view";
import { IssuesPage } from "@/features/work/issues-page";
import { TrackerDown } from "@/features/work/tracker-down";
import { requireWork } from "@/features/work/work-access";

export const metadata: Metadata = { title: "Issues" };

const ListPage = async ({ searchParams }: PageProps<"/issues">) => {
  const work = await requireWork();
  if (work.status === "down") return <TrackerDown reason={work.reason} path="/issues" />;
  return <IssuesPage actor={work.actor} view={readIssueView(await searchParams)} />;
};

export default ListPage;
