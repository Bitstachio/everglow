import { BarList } from "@/components/charts/bar-list";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty } from "@/components/charts/chart-states";
import { BarsSkeleton, SplitBarSkeleton, StatTileSkeleton } from "@/components/charts/figure-skeletons";
import { formatValue } from "@/components/charts/format";
import type { Series } from "@/components/charts/points";
import { SplitBar } from "@/components/charts/split-bar";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { PageLink } from "@/components/ui/button";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import {
  getEventNumbers,
  getOverview,
  getSafetyNumbers,
  type Overview,
  type SafetyNumbers,
} from "@/features/measure/api";
import {
  ColumnCard,
  FailedCard,
  FailedTile,
  LoadingCard,
  LoadingChart,
  NoNumbers,
  Part,
} from "@/features/measure/components/charts";
import { Freshness } from "@/features/measure/components/freshness";
import { ScreenHeader } from "@/features/measure/components/screen-header";
import { dayPoints } from "@/features/measure/days";
import { type Period, shortDay } from "@/features/measure/period";
import { aboutCallerWords, reasonName } from "@/features/measure/reasons";
import { changeOf, countOf, inPeriod, medianWords, notCounted, notMeasured, standsOut } from "@/features/measure/words";
import { serverNow } from "@/lib/time";

type SectionProps = { period: Period };

const cards = {
  accounts: { title: "New Accounts per Day", question: "How many people joined each day." },
  photos: { title: "Photos Added per Day", question: "How many photos reached a gallery each day." },
  status: { title: "Events by Status", question: "Where every event stands, whatever its age." },
  reasons: { title: "Reports by Reason", question: "What people report." },
  response: { title: "Response Time", question: "How fast moderators decide the reports that reach them." },
};

const LiveEvents = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return <FailedTile label="Live Events" />;
  const { live, closed } = events.totals;

  return (
    <StatTile
      label="Live Events"
      value={live.value === null ? null : formatValue(live.value)}
      missing={notCounted(events.range).short}
      aside={changeOf(live, { more: "good" })}
    >
      {closed.value === null
        ? `Events where at least ${events.liveContributors} people added a photo, counted when their gallery closes.`
        : `Galleries that closed ${inPeriod(events.range)} with photos from at least ${events.liveContributors} people, out of ${formatValue(closed.value)}. This is the number to grow.`}
    </StatTile>
  );
};

const AccountsAndPhotos = async ({ period }: SectionProps) => {
  const overview = await getOverview(period.from, period.to);
  if (!overview)
    return (
      <>
        <FailedTile label="New Accounts" />
        <FailedTile label="Photos Stored" />
      </>
    );
  const { totals, standing, range } = overview;

  return (
    <>
      <StatTile
        label="New Accounts"
        value={totals.newAccounts.value === null ? null : formatValue(totals.newAccounts.value)}
        missing={notCounted(range).short}
        aside={changeOf(totals.newAccounts, { more: "good" })}
      >
        {totals.newAccounts.value === null ? "People who joined." : `Joined ${inPeriod(range)}.`}
        {standing && ` That makes ${formatValue(standing.accounts)} in total.`}
      </StatTile>
      <StatTile
        label="Photos Stored"
        value={standing && formatValue(standing.photos)}
        missing={notMeasured(range).short}
        aside={standing ? { text: formatValue(standing.photoBytes, "bytes") } : undefined}
      >
        Originals{standing && ` at the end of ${shortDay(standing.day)}`}. Closing a gallery removes its photos, unless
        a report, a review or a suspension needs them.
      </StatTile>
    </>
  );
};

type DailyKey = "newAccounts" | "photosAdded";

const DailyCard = async ({
  period,
  card,
  name,
  field,
}: SectionProps & { card: keyof typeof cards; name: string; field: DailyKey }) => {
  const overview = await getOverview(period.from, period.to);
  if (!overview) return <FailedCard {...cards[card]} />;
  const { totals, range, days } = overview;
  const series: Series[] = [{ key: field, name, color: "blue" }];

  return (
    <ColumnCard
      {...cards[card]}
      answer={`${formatValue(totals[field].value ?? 0)} ${inPeriod(range)}. ${standsOut(days.map((one) => ({ day: one.day, value: one[field] })))}`}
      empty={notCounted(range)}
      step="Day"
      points={dayPoints(days, (one) => ({ [field]: one[field] }))}
      series={series}
    />
  );
};

const StatusCard = async ({ period }: SectionProps) => {
  const overview = await getOverview(period.from, period.to);
  if (!overview) return <FailedCard {...cards.status} />;
  const { standing, range } = overview;

  return (
    <ChartCard title={cards.status.title} description={standing ? statusWords(standing) : cards.status.question}>
      {standing ? (
        <SplitBar
          parts={[
            { label: "Upcoming", value: standing.upcomingEvents, color: "early" },
            { label: "Open", value: standing.openEvents, color: "middle" },
            { label: "Closed", value: standing.closedEvents, color: "late" },
          ]}
        />
      ) : (
        <NoNumbers why={notMeasured(range)} />
      )}
    </ChartCard>
  );
};

export const statusWords = ({
  day,
  upcomingEvents,
  openEvents,
  closedEvents,
  suspendedEvents,
}: NonNullable<Overview["standing"]>) => {
  const all = upcomingEvents + openEvents + closedEvents;
  if (all === 0) return `There were no events at the end of ${shortDay(day)}.`;
  if (all === 1)
    return `The only event at the end of ${shortDay(day)}. It ${suspendedEvents === 0 ? "isn’t" : "is"} suspended.`;
  // They are in the three parts already, so a part of their own would count them twice.
  const suspended = suspendedEvents === 0 ? "None is suspended." : `${formatValue(suspendedEvents)} of them suspended.`;
  return `All ${formatValue(all)} events at the end of ${shortDay(day)}, whatever their age. ${suspended}`;
};

const ReasonsCard = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return <FailedCard {...cards.reasons} />;
  const filed = safety.byReason.reduce((sum, one) => sum + one.filed, 0);
  const bars = safety.byReason
    .toSorted((one, other) => other.filed - one.filed)
    .map((one) => ({ label: reasonName(one.reason), value: one.filed }));

  return (
    <ChartCard
      title={cards.reasons.title}
      description={`${filed > 0 ? `${formatValue(filed)} filed in the last ${period.days} days.` : cards.reasons.question} ${aboutCallerWords(safety.aboutCaller)}`}
    >
      {filed > 0 ? (
        <BarList bars={bars} />
      ) : (
        <ChartEmpty title="No Reports">
          Nobody reported anything{safety.aboutCaller > 0 && " else"} in these days.
        </ChartEmpty>
      )}
    </ChartCard>
  );
};

/** Rounded down to whole hours, as deadlines are here. */
export const hoursSince = (at: string, now: number) =>
  countOf(Math.max(0, Math.floor((now - Date.parse(at)) / 3_600_000)), "hour", "hours");

/** Reports that moderators decided, in the last so many days. */
export const decidedWords = (decided: number, days: number) =>
  decided === 0
    ? `No report that reached moderators was decided in the last ${days} days.`
    : `How fast moderators decided the ${countOf(decided, "report that reached them and was", "reports that reached them and were")} closed.`;

/** What is waiting right now, whatever the period. */
const openWords = ({ limitHours, open, overdue }: SafetyNumbers["intimateImages"]) => {
  if (overdue > 0) return `${formatValue(overdue)} open for longer than that`;
  return open > 0 ? `${formatValue(open)} open, none over ${limitHours} hours` : "None open now";
};

const ResponseCard = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return <FailedCard {...cards.response} />;
  const { platform, intimateImages, open } = safety;
  const facts: { name: string; value: string; now?: string }[] = [
    {
      name: "Median Time to Close",
      value: platform.medianMinutes === null ? "None decided" : medianWords(platform.medianMinutes),
    },
    { name: `Closed within ${platform.goalHours} Hours`, value: shareOf(platform.withinGoal, platform.decided) },
    {
      name: `Intimate Images within ${intimateImages.limitHours} Hours`,
      value: shareOf(intimateImages.inTime, intimateImages.closed),
      now: openWords(intimateImages),
    },
    {
      name: "Oldest Open Report",
      value: open.oldestPlatformSince === null ? "None open" : hoursSince(open.oldestPlatformSince, serverNow()),
    },
  ];

  return (
    <ChartCard title={cards.response.title} description={decidedWords(platform.decided, period.days)}>
      <dl className="flex flex-col gap-5">
        {facts.map(({ name, value, now }) => (
          <div key={name} className="flex flex-col gap-1">
            <dt className="text-[13px] leading-4.5 text-gray-900">{name}</dt>
            <dd className="tabular-nums">{value}</dd>
            {now && <dd className={intimateImages.overdue > 0 ? "text-red-900" : ""}>{now}</dd>}
          </div>
        ))}
      </dl>
    </ChartCard>
  );
};

/** As tall as the four answers, so the row doesn't grow when they come. The third says two things. */
const ResponseSkeleton = () => (
  <Loading label={`Loading ${cards.response.title}`}>
    <div className="flex flex-col gap-5">
      {["h-10.5", "h-10.5", "h-16.5", "h-10.5"].map((height, index) => (
        <div key={index} className={`flex flex-col justify-evenly ${height}`}>
          <Skeleton className="w-44" />
          <Skeleton className="w-20" />
        </div>
      ))}
    </div>
  </Loading>
);

const shareOf = (part: number, whole: number) =>
  whole === 0 ? "None decided" : `${formatValue(part)} of ${formatValue(whole)}`;

type ScreenProps = {
  /** Null while the page itself is loading, which shows the same screen without its numbers. */ period: Period | null;
};

const loadingEvents = <StatTileSkeleton label="Live Events" length={135} />;
const loadingAccounts = ["New Accounts", "Photos Stored"].map((label) => (
  <StatTileSkeleton key={label} label={label} />
));

export const OverviewScreen = ({ period }: ScreenProps) => (
  <>
    <ScreenHeader
      title="Overview"
      description="How the app is doing. Days run from midnight to midnight in Toronto, up to yesterday. Counts leave out accounts that are being deleted."
      period={period}
      freshness={({ from, to }) => <Freshness counted={getOverview(from, to)} />}
    >
      <PageLink variant="primary" href="/big-picture">
        View Big Picture
      </PageLink>
    </ScreenHeader>
    <StatRow
      placeholder={
        <>
          {loadingEvents}
          {loadingAccounts}
        </>
      }
    >
      <Part period={period} isInRow skeleton={loadingEvents}>
        {(current) => <LiveEvents period={current} />}
      </Part>
      <Part period={period} isInRow skeleton={loadingAccounts}>
        {(current) => <AccountsAndPhotos period={current} />}
      </Part>
    </StatRow>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
      <Part period={period} skeleton={<LoadingChart title={cards.accounts.title} answer={100} height={180} />}>
        {(current) => <DailyCard period={current} card="accounts" name="New accounts" field="newAccounts" />}
      </Part>
      <Part period={period} skeleton={<LoadingChart title={cards.photos.title} answer={100} height={180} />}>
        {(current) => <DailyCard period={current} card="photos" name="Photos" field="photosAdded" />}
      </Part>
    </div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-4">
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.status.title} answer={90}>
            <SplitBarSkeleton label={cards.status.title} parts={3} />
          </LoadingCard>
        }
      >
        {(current) => <StatusCard period={current} />}
      </Part>
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.reasons.title} answer={70}>
            <BarsSkeleton label={cards.reasons.title} rows={7} />
          </LoadingCard>
        }
      >
        {(current) => <ReasonsCard period={current} />}
      </Part>
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.response.title} answer={80}>
            <ResponseSkeleton />
          </LoadingCard>
        }
      >
        {(current) => <ResponseCard period={current} />}
      </Part>
    </div>
  </>
);
