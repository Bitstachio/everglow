import { PageLink } from "@/components/ui/button";
import { LoadedAt } from "@/components/ui/loaded-at";
import type { Actor } from "@/features/work/access";
import { Board } from "@/features/work/board";
import { BOARD_STATUSES } from "@/features/work/board-columns";
import { listChoices } from "@/features/work/choices";
import { countOf } from "@/features/work/describe-issue";
import type { IssueStatus } from "@/features/work/generated/enums";
import { IssuesEditor } from "@/features/work/issue-editor";
import { filterOf, isNarrowed, issuesHref, type IssueView } from "@/features/work/issue-view";
import { countIssues, listIssues } from "@/features/work/list-issues";
import { NoIssuesYet, NothingMatches } from "@/features/work/no-issues";
import { isAfterAction } from "@/lib/after-action";
import { serverNow } from "@/lib/time";

/** How many cards a column shows before it links to the list, which has pages. */
const FIRST_FEW = 10;

type IssueBoardProps = { actor: Actor; view: IssueView };

const drawBoard = async ({ actor, view }: IssueBoardProps) => {
  const filter = filterOf(view);
  const [counts, ...columns] = await Promise.all([
    countIssues(actor, filter),
    ...BOARD_STATUSES.map(async (status) => ({
      status,
      issues: (await listIssues(actor, { ...filter, statuses: [status], limit: FIRST_FEW })).issues,
    })),
  ]);

  if (!counts.some(({ count }) => count > 0))
    return isNarrowed(view) ? <NothingMatches view={view} /> : <NoIssuesYet />;

  const countIn = (status: IssueStatus) => counts.find((row) => row.status === status)?.count ?? 0;
  const listHref = (status: IssueStatus | null) => issuesHref({ ...view, layout: "list", status });
  const givenUp = countIn("CANCELED") + countIn("DUPLICATE");

  return (
    <div className="flex flex-col gap-4">
      <Board
        loadedAt={<LoadedAt now={serverNow()} />}
        columns={columns.map(({ status, issues }) => ({
          status,
          issues,
          // Counted by itself, so an issue that moves at that moment can be in one and not in the other.
          count: Math.max(countIn(status), issues.length),
          href: listHref(status),
        }))}
      />
      {givenUp > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-gray-900">
          {countOf(givenUp, "canceled or duplicate issue")} {givenUp === 1 ? "is" : "are"} only in the list.
          <PageLink href={listHref(null)}>Show List</PageLink>
        </p>
      )}
    </div>
  );
};

export const IssueBoard = async (props: IssueBoardProps) => {
  const [choices, board] = await Promise.all([listChoices(props.actor), drawBoard(props)]);
  return (
    <IssuesEditor choices={choices} memberId={props.actor.id} isAfterAction={await isAfterAction()}>
      {board}
    </IssuesEditor>
  );
};
