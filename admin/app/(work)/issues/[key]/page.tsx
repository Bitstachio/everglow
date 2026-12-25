import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { TimeAgo } from "@/components/ui/time";
import { BranchCard } from "@/features/work/branch-card";
import { commentsHref, describeActor, issueHref } from "@/features/work/describe-issue";
import { listChoices } from "@/features/work/choices";
import { CommentForm } from "@/features/work/comment-form";
import { CloseButton } from "@/features/work/close-button";
import { toEditable } from "@/features/work/editable-issue";
import { DoneCard } from "@/features/work/done-card";
import { findIssue } from "@/features/work/find-issue";
import { LatestActivity } from "@/features/work/issue-activity";
import { ActivitySkeleton, CommentsSkeleton } from "@/features/work/issue-skeletons";
import { IssueColumns } from "@/features/work/issue-columns";
import { IssueComments } from "@/features/work/issue-comments";
import { IssueEditor, IssuesEditor } from "@/features/work/issue-editor";
import { formatIssueKey, readIssueKey } from "@/features/work/issue-key";
import { IssueDetailsCard } from "@/features/work/issue-details-card";
import { MemberName } from "@/features/work/issue-marks";
import { IssueTextCard } from "@/features/work/issue-text-card";
import { IssueTitle } from "@/features/work/issue-title";
import { Markdown } from "@/features/work/markdown";
import { readTrackerPage } from "@/features/work/page";
import { SubIssues } from "@/features/work/sub-issues";
import { TrackerDown } from "@/features/work/tracker-down";
import { requireWork } from "@/features/work/work-access";
import { serverNow } from "@/lib/time";

/** Only the key: what the issue says is for people who may open it. */
export const generateMetadata = async ({ params }: PageProps<"/issues/[key]">): Promise<Metadata> => {
  const number = readIssueKey((await params).key);
  return { title: number === null ? "Issue" : formatIssueKey(number) };
};

const IssuePage = async ({ params, searchParams }: PageProps<"/issues/[key]">) => {
  const work = await requireWork();
  const { key } = await params;
  if (work.status === "down") return <TrackerDown reason={work.reason} path={issueHref(key)} />;

  const [issue, choices] = await Promise.all([findIssue(work.actor, key), listChoices(work.actor)]);
  if (!issue) notFound();
  const editable = toEditable(issue);
  const page = readTrackerPage(await searchParams);

  return (
    <IssuesEditor key={issue.key} choices={choices} memberId={work.actor.id}>
      <IssueEditor issue={editable}>
        <PageHeader
          back={{ href: "/issues", label: "Issues" }}
          title={<IssueTitle memberId={work.actor.id} />}
          description={
            <>
              {issue.key} · Updated{" "}
              <span className="lowercase">
                <TimeAgo at={issue.updatedAt.toISOString()} now={serverNow()} />
              </span>
            </>
          }
          actions={
            <>
              <CopyButton label="Copy Link" path={issueHref(issue.key)} />
              <CloseButton />
            </>
          }
        />
        <IssueColumns
          main={
            <>
              <IssueTextCard people={choices.members} memberId={work.actor.id} drawn={issue.description}>
                {issue.description.trim() ? (
                  <Markdown text={issue.description} mentions={issue.mentions} canTick />
                ) : (
                  <p className="text-gray-900">Add a description…</p>
                )}
              </IssueTextCard>
              <SubIssues issue={issue} />
              <PageStatus page={page} />
              <DoneCard id="comments" title="Comments">
                <LoadBoundary key={commentsHref(issue.key, page)} what="The comments">
                  <Suspense fallback={<CommentsSkeleton />}>
                    <IssueComments actor={work.actor} issueKey={issue.key} page={page} people={choices.members} />
                  </Suspense>
                </LoadBoundary>
                <CommentForm
                  issueKey={issue.key}
                  people={choices.members}
                  memberId={work.actor.id}
                  isFirstPage={page.number === 1}
                />
              </DoneCard>
            </>
          }
          side={
            <>
              <IssueDetailsCard
                createdBy={
                  <MemberName member={{ ...issue.createdBy, name: describeActor(issue.createdBy, issue.createdFor) }} />
                }
              />
              <BranchCard issue={issue} />
              <Card title="Activity">
                <LoadBoundary what="The activity">
                  <Suspense fallback={<ActivitySkeleton />}>
                    <LatestActivity actor={work.actor} issueKey={issue.key} />
                  </Suspense>
                </LoadBoundary>
              </Card>
            </>
          }
        />
      </IssueEditor>
    </IssuesEditor>
  );
};

export default IssuePage;
