import { type ReactNode, Suspense } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty, ReloadButton, TextSkeleton } from "@/components/charts/chart-states";
import { StatTileSkeleton } from "@/components/charts/figure-skeletons";
import { formatShare, formatValue } from "@/components/charts/format";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { Steady } from "@/components/charts/steady";
import { Badge } from "@/components/ui/badge";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LoadedAt, LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { Note } from "@/components/ui/note";
import { PageHeader } from "@/components/ui/page-header";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { Cell, type Column, RowHeader, Table, TableRow, TableSkeleton } from "@/components/ui/table";
import { TimeAgo } from "@/components/ui/time";
import { type AppHealth, getAppHealth } from "@/features/measure/api";
import { FailedCard, FailedTile, LoadingCard } from "@/features/measure/components/charts";
import { type Job, jobName, jobStatus, runTime, scheduleOf } from "@/features/measure/jobs";
import { countOf, share } from "@/features/measure/words";

const tiles = ["Healthy Jobs", "Notifications Delivered"];

const cards = {
  jobs: { title: "Background Jobs", question: "Whether the work that runs by itself is getting done." },
  stuck: { title: "Stuck Work", question: "What didn’t go through and may need a person." },
};

const isProblem = ({ status }: Pick<Job, "status">) => status === "LATE" || status === "FAILING";

/** As long for five jobs as for none, so the page doesn't move when it comes. The table has the rest, worst first. */
export const verdict = (jobs: Pick<Job, "job" | "status">[]) => {
  const [problem, ...others] = jobs.filter(isProblem);
  if (!problem && jobs.some(({ status }) => status === "UNKNOWN"))
    return {
      tone: "amber",
      title: "Not Every Job Can Be Read",
      text: "Everglow says something about a job that is newer than this dashboard. No other job is late or failing.",
    } as const;
  if (!problem)
    return {
      tone: "green",
      title: "No Job Needs a Look",
      text: "No background job is late, and none failed the last time it ran.",
    } as const;
  if (others.length > 0)
    return {
      tone: "red",
      title: `${others.length + 1} Jobs Need a Look`,
      text: "They come first below, with the names to look for in the API’s logs.",
    } as const;
  const what = problem.status === "LATE" ? "is overdue" : "failed the last time it ran";
  return {
    tone: "red",
    title: "A Job Needs a Look",
    text: `“${jobName(problem.job)}” ${what}. It comes first below.`,
  } as const;
};

const Verdict = async () => {
  const health = await getAppHealth();
  if (!health) return <Note>Everglow didn’t say how the jobs are doing.</Note>;
  const { tone, title, text } = verdict(health.jobs);

  return (
    <Note tone={tone} title={title}>
      {text}
    </Note>
  );
};

const Tiles = async () => {
  const health = await getAppHealth();
  if (!health) return tiles.map((label) => <FailedTile key={label} label={label} />);
  const { jobs, notifications } = health;
  const { delivered, failed, waiting } = notifications;
  const reached = share(delivered, delivered + failed);

  return (
    <>
      <StatTile label="Healthy Jobs" {...healthyJobs(jobs)} />
      <StatTile
        label="Notifications Delivered"
        value={reached === null ? null : formatShare(reached, 1)}
        missing="None sent"
        aside={{ text: `${formatValue(delivered)} of ${formatValue(delivered + failed)}` }}
      >
        Accepted by Apple or Google in the last 24 hours, counted for each phone.
        {waiting > 0 && ` ${formatValue(waiting)} more ${waiting === 1 ? "has" : "have"} no answer yet.`}
      </StatTile>
    </>
  );
};

/** A job that is switched off isn't unhealthy, and one nobody has seen isn't healthy. */
export const healthyJobs = (jobs: Pick<Job, "status">[]) => {
  const on = jobs.filter(({ status }) => status !== "SWITCHED_OFF");
  const healthy = on.filter(({ status }) => status === "HEALTHY" || status === "RUNNING").length;
  const unseen = on.filter(({ status }) => status === "NOT_SEEN").length;
  const off = jobs.length - on.length;
  const notes = [
    unseen > 0 && `${formatValue(unseen)} ${unseen === 1 ? "hasn’t" : "haven’t"} been seen yet.`,
    off > 0 && `${formatValue(off)} ${off === 1 ? "is" : "are"} switched off and not counted.`,
  ].filter(Boolean);
  return {
    value: on.length === 0 ? null : `${formatValue(healthy)} of ${formatValue(on.length)}`,
    missing: "No jobs",
    children: `Ran on time, and the last run worked. ${notes.join(" ")}`.trim(),
  };
};

const jobColumns: Column[] = [
  { label: "Job", width: "w-[25%]" },
  { label: "Schedule", width: "w-[18%]" },
  { label: "Last Finished", width: "w-[18%]" },
  { label: "Longest Run", width: "w-[14%]", align: "right" },
  { label: "Status", width: "w-[25%]" },
];

const JobsCard = async () => {
  const health = await getAppHealth();
  if (!health) return <FailedCard {...cards.jobs} />;
  const now = Date.parse(health.checkedAt);
  // Everglow lists the worst first. A job that recovered belongs above the ones that never failed.
  const rank = (job: Job) => (jobStatus(job).label === "Warning" ? 0 : job.status === "HEALTHY" ? 1 : null);
  const jobs = health.jobs.toSorted((one, other) => {
    const [first, second] = [rank(one), rank(other)];
    return first === null || second === null ? 0 : first - second;
  });

  return (
    <ChartCard
      title={cards.jobs.title}
      description="Anything late or struggling is listed first. Under each name is the one the API’s logs use. Times are Toronto times, and these records can be 15 minutes behind."
    >
      <Table label={cards.jobs.title} columns={jobColumns} minWidth="min-w-240">
        {jobs.map((job) => {
          const { label, tone } = jobStatus(job);
          return (
            <TableRow key={job.job}>
              <RowHeader>
                <span className="block font-medium">{jobName(job.job)}</span>
                <span className="block text-[13px] leading-4.5 text-gray-900">{job.job}</span>
              </RowHeader>
              <Cell>{scheduleOf(job, now)}</Cell>
              <Cell>
                {job.lastSucceededAt ? <TimeAgo at={job.lastSucceededAt} now={now} /> : "—"}
                {job.status === "FAILING" && job.lastFailedAt && (
                  <span className="block text-[13px] leading-4.5 text-gray-900">
                    Failed <TimeAgo at={job.lastFailedAt} now={now} />
                  </span>
                )}
              </Cell>
              <Cell align="right">{job.longestMs === null ? "—" : runTime(job.longestMs)}</Cell>
              <Cell>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={tone}>{label}</Badge>
                  {job.failuresLast7Days > 0 && (
                    <span className="flex min-h-8 flex-wrap items-center gap-x-1 text-[13px] text-gray-900">
                      {formatValue(job.failuresLast7Days)} failed in 7 days
                    </span>
                  )}
                </span>
              </Cell>
            </TableRow>
          );
        })}
      </Table>
    </ChartCard>
  );
};

const stuckWork = ({ accountDeletions, evidenceCopies, notifications }: AppHealth["stuck"]) =>
  [
    {
      count: accountDeletions,
      name: countOf(accountDeletions, "account deletion", "account deletions"),
      text: "Used up every try. Someone has to finish it by hand.",
    },
    {
      count: evidenceCopies,
      name: countOf(evidenceCopies, "evidence copy", "evidence copies"),
      text: "Failed, with another try to come. The originals are kept until the copy works.",
    },
    {
      count: notifications,
      name: countOf(notifications, "notification", "notifications"),
      text: "Failed every try in the last 7 days, and won’t be sent again.",
    },
  ].filter(({ count }) => count > 0);

const stuckGrid = "grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-x-6 gap-y-5";

const StuckSkeleton = () => (
  <Loading label={`Loading ${cards.stuck.title}`}>
    <div className={stuckGrid}>
      {[55, 80, 65].map((length) => (
        <div key={length} className="flex flex-col gap-0.5">
          <span className="flex h-5 items-center">
            <Skeleton className="w-32" />
          </span>
          <p className="text-[13px] leading-4.5 text-pretty">
            <TextSkeleton length={length} />
          </p>
        </div>
      ))}
    </div>
  </Loading>
);

const StuckCard = async () => {
  const health = await getAppHealth();
  if (!health) return <FailedCard {...cards.stuck} />;
  const work = stuckWork(health.stuck);

  return (
    <ChartCard title={cards.stuck.title} description={cards.stuck.question}>
      {work.length === 0 ? (
        <ChartEmpty title="Nothing Is Stuck">
          There is no failed account deletion, evidence copy or notification.
        </ChartEmpty>
      ) : (
        <dl className={stuckGrid}>
          {work.map(({ name, text }) => (
            <div key={name} className="flex flex-col gap-0.5">
              <dt className="font-medium">{name}</dt>
              <dd className="text-[13px] leading-4.5 text-pretty text-gray-900">{text}</dd>
            </div>
          ))}
        </dl>
      )}
    </ChartCard>
  );
};

/** A way to try again when the answer didn't come, in the same place. */
const HealthLoadedAt = async () => {
  const health = await getAppHealth();
  return health ? <LoadedAt now={Date.parse(health.checkedAt)} /> : <ReloadButton />;
};

/** How many jobs Everglow has today. More or fewer only move the page a little while it loads. */
const JOBS = 13;

type ScreenProps = {
  /** While the page itself is loading, which shows the same screen without its numbers. */ isLoading?: boolean;
};

export const AppHealthScreen = ({ isLoading = false }: ScreenProps) => {
  const load = (skeleton: ReactNode, content: ReactNode) =>
    isLoading ? (
      skeleton
    ) : (
      <LoadBoundary what="This part">
        <Suspense fallback={skeleton}>{content}</Suspense>
      </LoadBoundary>
    );
  const part = (skeleton: ReactNode, content: ReactNode) => (
    <Steady placeholder={skeleton}>{load(skeleton, content)}</Steady>
  );
  const loadingTiles = tiles.map((label) => <StatTileSkeleton key={label} label={label} length={100} />);

  return (
    <>
      <PageHeader
        title="App Health"
        description="Whether the background jobs and notifications are working right now."
        actions={load(<LoadedAtSkeleton />, <HealthLoadedAt />)}
      />
      {part(
        <Loading label="Loading what needs a look">
          <Note>
            <TextSkeleton length={90} />
          </Note>
        </Loading>,
        <Verdict />,
      )}
      <StatRow placeholder={loadingTiles}>{load(loadingTiles, <Tiles />)}</StatRow>
      {part(
        <LoadingCard title={cards.jobs.title} answer={165}>
          <TableSkeleton
            label={cards.jobs.title}
            columns={jobColumns}
            minWidth="min-w-240"
            rows={JOBS}
            rowHeight="h-9.5"
          />
        </LoadingCard>,
        <JobsCard />,
      )}
      {part(
        <LoadingCard title={cards.stuck.title} answer={45}>
          <StuckSkeleton />
        </LoadingCard>,
        <StuckCard />,
      )}
    </>
  );
};
