import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { activityHref, issueHref } from "@/features/work/describe-issue";
import { findIssue } from "@/features/work/find-issue";
import { AllActivity } from "@/features/work/issue-activity";
import { AllActivitySkeleton } from "@/features/work/issue-skeletons";
import { readTrackerPage } from "@/features/work/page";
import { TrackerDown } from "@/features/work/tracker-down";
import { requireWork } from "@/features/work/work-access";

export const metadata: Metadata = { title: "Activity" };

const ActivityPage = async ({ params, searchParams }: PageProps<"/issues/[key]/activity">) => {
  const work = await requireWork();
  const { key } = await params;
  if (work.status === "down") return <TrackerDown reason={work.reason} path={activityHref(key)} />;

  const issue = await findIssue(work.actor, key);
  if (!issue) notFound();
  const page = readTrackerPage(await searchParams);

  return (
    <>
      <PageHeader
        back={{ href: issueHref(issue.key), label: issue.key }}
        title="Activity"
        description={`Everything that happened to “${issue.title}”.`}
      />
      <PageStatus page={page} />
      <LoadBoundary key={activityHref(issue.key, page)} what="The activity">
        <Suspense fallback={<AllActivitySkeleton />}>
          <AllActivity actor={work.actor} issueKey={issue.key} page={page} />
        </Suspense>
      </LoadBoundary>
    </>
  );
};

export default ActivityPage;
