import { PageLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadedAt } from "@/components/ui/loaded-at";
import { Pagination } from "@/components/ui/pagination";
import type { Actor } from "@/features/work/access";
import { listChoices } from "@/features/work/choices";
import { countOf, STATUSES_BY_URGENCY, statusLabels } from "@/features/work/describe-issue";
import type { IssueStatus } from "@/features/work/generated/enums";
import { IssuesEditor } from "@/features/work/issue-editor";
import { formatIssueKey } from "@/features/work/issue-key";
import { StatusBadge } from "@/features/work/issue-marks";
import { IssueTable } from "@/features/work/issue-table";
import { filterOf, isNarrowed, issuesHref, type IssueView } from "@/features/work/issue-view";
import { countIssues, listIssues, readSearchedNumber } from "@/features/work/list-issues";
import { NoIssuesYet, NothingMatches } from "@/features/work/no-issues";
import { cursorOf, firstPage } from "@/lib/list-page";
import { isAfterAction } from "@/lib/after-action";
import { serverNow } from "@/lib/time";

/** How many of a status the list shows before it offers to show all of them. */
const FIRST_FEW = 25;

/** Someone is on these, or should be next. The rest is one line each, unless a search asks for it. */
const AT_HAND: IssueStatus[] = ["IN_REVIEW", "IN_PROGRESS", "TODO"];

const about: Partial<Record<IssueStatus, string>> = {
  BACKLOG: "Planned, but nobody is starting yet.",
  DONE: "Closed issues stay here and stay searchable.",
  CANCELED: "Closed without being done.",
  DUPLICATE: "Closed, because the same work is in another issue.",
};

type GroupProps = { actor: Actor; view: IssueView; status: IssueStatus; count: number; now: number };

const GroupHeading = ({ status, count }: { status: IssueStatus; count: number }) => (
  <h2 className="flex items-center gap-2">
    <StatusBadge status={status} />
    <span className="text-gray-900">{countOf(count, "issue")}</span>
  </h2>
);

/** The first few of one status. */
const OpenGroup = async ({ actor, view, status, count, now }: GroupProps) => {
  const { issues } = await listIssues(actor, { ...filterOf(view), statuses: [status], limit: FIRST_FEW });

  return (
    <section className="flex flex-col gap-3">
      <GroupHeading status={status} count={count} />
      <IssueTable label={statusLabels[status]} issues={issues} now={now} />
      {count > issues.length && (
        <div>
          <PageLink href={issuesHref({ ...view, status })}>
            Show All {count} in {statusLabels[status]}
          </PageLink>
        </div>
      )}
    </section>
  );
};

const FoldedGroup = ({ view, status, count }: Omit<GroupProps, "actor" | "now">) => (
  <section className="flex flex-wrap items-center gap-3 rounded-table p-3 ring-1 ring-gray-400">
    <h2 className="flex">
      <StatusBadge status={status} />
    </h2>
    <p className="min-w-0 flex-[1_1_240px] text-gray-900">
      {countOf(count, "issue")}. {about[status]}
    </p>
    <PageLink href={issuesHref({ ...view, status })}>Show {statusLabels[status]}</PageLink>
  </section>
);

const EmptyPage = ({ view, status }: { view: IssueView; status: IssueStatus }) => {
  // Issues move to another status, so a page that had some can be empty later.
  if (view.page.number > 1) {
    return <EmptyState title="Nothing Left on This Page" description="The pages before it may still have issues." />;
  }
  if (isNarrowed(view)) return <NothingMatches view={view} />;
  return <EmptyState title="No Issues" description={`Nothing is in ${statusLabels[status]} right now.`} />;
};

/** Every issue of one status, page by page. */
const WholeStatus = async ({ actor, view, status, count, now }: GroupProps) => {
  const { issues, nextCursor } = await listIssues(actor, {
    ...filterOf(view),
    statuses: [status],
    cursor: cursorOf(view.page),
  });

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GroupHeading status={status} count={count} />
        <PageLink href={issuesHref({ ...view, status: null, page: firstPage })}>Show All Statuses</PageLink>
      </div>
      {issues.length > 0 ? (
        <IssueTable label={statusLabels[status]} issues={issues} now={now} />
      ) : (
        <EmptyPage view={view} status={status} />
      )}
      <Pagination
        label="Issue Pages"
        page={view.page}
        nextCursor={nextCursor}
        count={issues.length}
        nouns={["issue", "issues"]}
        hrefOf={(page) => issuesHref({ ...view, page })}
      />
    </section>
  );
};

/** Where the issue is whose key was searched, if it is under the filters. */
const statusOfAsked = async (actor: Actor, view: IssueView) => {
  const number = readSearchedNumber(view.search ?? "");
  if (number === null) return null;
  const [first] = (await listIssues(actor, { ...filterOf(view), limit: 2 })).issues;
  return first?.key === formatIssueKey(number) ? first.status : null;
};

type IssueListProps = { actor: Actor; view: IssueView };

const drawGroups = async ({ actor, view, now }: IssueListProps & { now: number }) => {
  const counts = new Map((await countIssues(actor, filterOf(view))).map(({ status, count }) => [status, count]));
  const countIn = (status: IssueStatus) => counts.get(status) ?? 0;

  if (view.status) {
    return <WholeStatus actor={actor} view={view} status={view.status} count={countIn(view.status)} now={now} />;
  }

  const statuses = STATUSES_BY_URGENCY.filter((status) => countIn(status) > 0);
  if (!statuses.length) {
    return isNarrowed(view) ? <NothingMatches view={view} /> : <NoIssuesYet />;
  }

  const asked = await statusOfAsked(actor, view);
  const inOrder = statuses.toSorted((a, b) => Number(b === asked) - Number(a === asked));
  return inOrder.map((status) => {
    const group = { view, status, count: countIn(status) };
    const isOpen = view.search !== null || AT_HAND.includes(status);
    return isOpen ? (
      <OpenGroup key={status} actor={actor} now={now} {...group} />
    ) : (
      <FoldedGroup key={status} {...group} />
    );
  });
};

export const IssueList = async (props: IssueListProps) => {
  const now = serverNow();
  const [choices, groups] = await Promise.all([listChoices(props.actor), drawGroups({ ...props, now })]);

  return (
    <IssuesEditor choices={choices} memberId={props.actor.id} isAfterAction={await isAfterAction()}>
      <div className="flex flex-col gap-6">
        <div className="-mb-3 flex justify-end">
          <LoadedAt now={now} />
        </div>
        {groups}
      </div>
    </IssuesEditor>
  );
};
