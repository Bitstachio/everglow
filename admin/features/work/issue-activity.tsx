import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { Timeline } from "@/components/ui/timeline";
import type { Actor } from "@/features/work/access";
import { describeEntry } from "@/features/work/describe-activity";
import { activityHref, describeActor } from "@/features/work/describe-issue";
import { listActivity } from "@/features/work/list-activity";
import { cursorOf, type ListPage } from "@/lib/list-page";
import { serverNow } from "@/lib/time";

/** How many the issue's own page shows before it offers all of them. */
const LATEST = 8;

type Entries = Awaited<ReturnType<typeof listActivity>>["entries"];

const toTimeline = (entries: Entries) =>
  entries.map(({ createdAt, actor, actingFor, ...entry }) => ({
    at: createdAt.toISOString(),
    title: describeEntry(entry),
    description: describeActor(actor, actingFor),
  }));

export const LatestActivity = async ({ actor, issueKey }: { actor: Actor; issueKey: string }) => {
  const { entries, nextCursor } = await listActivity(actor, issueKey, { limit: LATEST });
  return (
    <>
      <Timeline entries={toTimeline(entries)} agoFrom={serverNow()} />
      {nextCursor && (
        <div>
          <PageLink href={activityHref(issueKey)}>Show All Activity</PageLink>
        </div>
      )}
    </>
  );
};

type AllActivityProps = { actor: Actor; issueKey: string; page: ListPage };

export const AllActivity = async ({ actor, issueKey, page }: AllActivityProps) => {
  const { entries, nextCursor } = await listActivity(actor, issueKey, { cursor: cursorOf(page) });
  return (
    <>
      {entries.length ? (
        <Card title="Newest First">
          <Timeline entries={toTimeline(entries)} />
        </Card>
      ) : (
        <EmptyState title="Nothing on This Page" description="There is no earlier activity." />
      )}
      <Pagination
        label="Activity Pages"
        page={page}
        nextCursor={nextCursor}
        count={entries.length}
        nouns={["entry", "entries"]}
        steps={["Newer", "Older"]}
        hrefOf={(to) => activityHref(issueKey, to)}
      />
    </>
  );
};
