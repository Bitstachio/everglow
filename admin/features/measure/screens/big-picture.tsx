import Link from "next/link";
import type { ReactNode } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty, ReloadButton, TextSkeleton } from "@/components/charts/chart-states";
import { formatValue, type ValueFormat } from "@/components/charts/format";
import { Sparkline } from "@/components/charts/sparkline";
import { PageLink } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { Cell, type Column, RowHeader, Table, TableRow, TableSkeleton } from "@/components/ui/table";
import {
  type EventNumbers,
  getEventNumbers,
  getGrowth,
  getOverview,
  getPlans,
  type Growth,
  type Overview,
  type Plans,
} from "@/features/measure/api";
import { FailedCard, LineCard, LoadingCard, LoadingChart, NoNumbers, Part } from "@/features/measure/components/charts";
import { Freshness } from "@/features/measure/components/freshness";
import { ScreenHeader } from "@/features/measure/components/screen-header";
import { WEEK_DAYS, weekPoints, WEEKS } from "@/features/measure/days";
import { allRefusals } from "@/features/measure/limits";
import { lastDays, type Period } from "@/features/measure/period";
import { changeOf, countOf, inPeriod, inWords, notCounted, pointsBetween, share } from "@/features/measure/words";

type SectionProps = { period: Period };

const cards = {
  alive: { title: "Do Events Come Alive?", question: "Whether events turn into shared albums." },
  live: { title: "Live Events", question: "The one number to grow: events that turned into a shared album." },
  related: {
    title: "Related Numbers",
    question: "What else happened in the same days. They can move together with Live Events without being the reason.",
  },
  loop: {
    title: "The Invite Loop",
    question: "Events created, the guests who joined, and how many of them were new to Everglow.",
  },
};

type Insight = { title: string; text: string };

type InsightCardProps = { title: ReactNode; text: ReactNode; action: ReactNode };

/** One finding in words, with where to look for more. */
const InsightCard = ({ title, text, action }: InsightCardProps) => (
  <section className="flex min-w-0 flex-1 flex-col items-start gap-3 rounded-card bg-background p-5 shadow-card">
    <h3 className="text-base font-semibold tracking-[-0.02em]">{title}</h3>
    <p className="text-pretty text-gray-900">{text}</p>
    <div className="mt-auto pt-1">{action}</div>
  </section>
);

const InsightSkeleton = ({ label }: { label: string }) => (
  <Loading label={`Loading ${label}`}>
    <InsightCard
      title={<TextSkeleton length={40} />}
      text={<TextSkeleton length={90} />}
      action={
        <span className="block h-8 w-40 rounded-control bg-gray-200 motion-safe:animate-pulse pointer-coarse:h-11" />
      }
    />
  </Loading>
);

/** How many events came alive, and whether the others had a guest. */
export const aliveInsight = ({ totals, steps, liveContributors, range }: EventNumbers): Insight => {
  const { closed, live } = totals;
  if (!closed.value)
    return {
      title: cards.alive.title,
      text: closed.value === null ? `${inWords(notCounted(range))}.` : "No gallery closed in these days.",
    };
  const alive = live.value ?? 0;
  const others = closed.value - alive;
  // Several people added photos to a live event, so it had a guest.
  const withGuest = Math.min(Math.max(steps.hadGuest - alive, 0), others);
  const rest =
    others === 1
      ? `The other one ${withGuest === 1 ? "had" : "never had"} a guest.`
      : `Of the other ${formatValue(others)}, ${formatValue(withGuest)} had a guest and ${formatValue(others - withGuest)} never did.`;
  return {
    title: `${formatValue(alive)} of ${countOf(closed.value, "event", "events")} came alive`,
    text: `At least ${liveContributors} people added a photo. ${others > 0 ? rest : ""}`.trim(),
  };
};

const AliveCard = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events)
    return (
      <InsightCard
        title={cards.alive.title}
        text="These numbers didn’t load. Everglow didn’t answer the way it should."
        action={<ReloadButton />}
      />
    );
  return (
    <InsightCard {...aliveInsight(events)} action={<PageLink href="/event-quality">View Event Quality</PageLink>} />
  );
};

const LIVE_WEEKS = 6;

const LiveCard = async ({ period }: SectionProps) => {
  const { from, to } = lastDays(LIVE_WEEKS * WEEK_DAYS);
  const [weeks, events] = await Promise.all([getEventNumbers(from, to), getEventNumbers(period.from, period.to)]);
  if (!weeks || !events) return <FailedCard {...cards.live} />;
  const { live } = events.totals;
  const change = changeOf(live, { more: "good" });
  const total =
    live.value === null
      ? `${inWords(notCounted(events.range))}.`
      : `${formatValue(live.value)} ${inPeriod(events.range)}${change ? `, ${change.text === "No change" ? "the same as" : `${change.text} against`} the ${period.days} days before` : ""}.`;

  return (
    <LineCard
      {...cards.live}
      answer={`The one number to grow: events where at least ${events.liveContributors} people added a photo, counted when the gallery closes. ${total} The chart shows the last ${LIVE_WEEKS} weeks.`}
      empty={notCounted(weeks.range)}
      step="Week"
      points={weekPoints(weeks.days, (one) => ({ live: one.live }))}
      series={[{ key: "live", name: "Live events", color: "blue" }]}
      howToRead="Each point counts the galleries that closed in that week."
    />
  );
};

type RelatedNumber = {
  name: string;
  text: string;
  value: string | null;
  /** Why there is no value, under the dash. */
  missing: string;
  change?: ReturnType<typeof changeOf>;
  trend: { values: (number | null)[]; format?: ValueFormat } | null;
  page: { name: string; href: string };
};

const numberColumns: Column[] = [
  { label: "Number", width: "w-[42%]" },
  { label: "This Period", width: "w-[14%]", align: "right" },
  { label: "Change", width: "w-[14%]", align: "right" },
  { label: `${WEEKS}-Week Trend`, width: "w-[18%]" },
  { label: "Page", width: "w-[12%]" },
];

const changeTones = { good: "text-green-900", bad: "text-red-900", plain: "text-gray-900" };

const eventNumbers = (now: EventNumbers, weeks: EventNumbers): RelatedNumber[] => {
  const { closed, live, guests } = now.totals;
  const [each, alive] = [share(guests.value, closed.value), share(live.value, closed.value)];
  const page = { name: "Event Quality", href: "/event-quality" };
  const missing = closed.value === null ? notCounted(now.range).short : "None closed";
  return [
    {
      name: "Guests per Event",
      text: "Members who weren’t organizers, when the gallery closed.",
      value: each === null ? null : formatValue(each, "decimal"),
      missing,
      change: changeOf(
        { value: each, previous: share(guests.previous, closed.previous) },
        { more: "good", as: "decimal" },
      ),
      // Everglow has no guests per day, only for the whole period.
      trend: null,
      page,
    },
    {
      name: "Events That Came Alive",
      text: `At least ${now.liveContributors} people added a photo.`,
      value: alive === null ? null : formatValue(alive, "percent"),
      missing,
      change: pointsBetween(alive, share(live.previous, closed.previous), "good"),
      trend: {
        values: weekPoints(weeks.days, (one) => ({ live: one.live, closed: one.closed })).map(({ values }) =>
          share(values.live ?? null, values.closed ?? null),
        ),
        format: "percent",
      },
      page,
    },
  ];
};

/** One count for each week. A week that is short of a day would look like growth or a fall, so it leaves a gap. */
const weeklyTrend = <T extends Overview["days"][number] | Plans["days"][number]>(
  days: T[],
  valueOf: (day: T) => number | null,
) =>
  weekPoints(days, (one) => ({ value: valueOf(one) })).map(({ values, state }) =>
    state === "partial" ? null : (values.value ?? null),
  );

const eventsCreated = (now: Overview, weeks: Overview): RelatedNumber => ({
  name: "Events Created",
  text: "How many events hosts created.",
  value: now.totals.newEvents.value === null ? null : formatValue(now.totals.newEvents.value),
  missing: notCounted(now.range).short,
  change: changeOf(now.totals.newEvents, { more: "good" }),
  trend: { values: weeklyTrend(weeks.days, ({ newEvents }) => newEvents) },
  page: { name: "Growth", href: "/growth" },
});

const limitsHit = (now: Plans, weeks: Plans): RelatedNumber => {
  const hits = allRefusals(now.refusals);
  const perDay = ({ activeEvents, eventMembers, eventStorage }: Plans["days"][number]) =>
    activeEvents === null || eventMembers === null || eventStorage === null
      ? null
      : activeEvents + eventMembers + eventStorage;
  return {
    name: "Refused Requests",
    text: "Over a limit. Where it can, the app stops people earlier.",
    value: hits.value === null ? null : formatValue(hits.value),
    missing: notCounted(now.range).short,
    change: changeOf(hits, { more: "neither", as: "count" }),
    trend: { values: weeklyTrend(weeks.days, perDay) },
    page: { name: "Plans", href: "/plans" },
  };
};

const RelatedCard = async ({ period }: SectionProps) => {
  const { from, to } = lastDays(WEEKS * WEEK_DAYS);
  const [overview, overviewWeeks, events, eventWeeks, plans, planWeeks] = await Promise.all([
    getOverview(period.from, period.to),
    getOverview(from, to),
    getEventNumbers(period.from, period.to),
    getEventNumbers(from, to),
    getPlans(period.from, period.to),
    getPlans(from, to),
  ]);
  const numbers = [
    ...(overview && overviewWeeks ? [eventsCreated(overview, overviewWeeks)] : []),
    ...(events && eventWeeks ? eventNumbers(events, eventWeeks) : []),
    ...(plans && planWeeks ? [limitsHit(plans, planWeeks)] : []),
  ];
  if (numbers.length === 0) return <FailedCard {...cards.related} />;
  // One route failing leaves its rows out, and the card has to say so.
  const isShort = numbers.length < 4;

  return (
    <ChartCard title={cards.related.title} description={cards.related.question}>
      <Table label={cards.related.title} columns={numberColumns} minWidth="min-w-240">
        {numbers.map(({ name, text, value, missing, change, trend, page }) => (
          <TableRow key={name}>
            <RowHeader>
              <span className="block font-medium">{name}</span>
              <span className="block text-[13px] text-gray-900">{text}</span>
            </RowHeader>
            <Cell align="right">
              <span className="block text-base leading-5 font-semibold tabular-nums">{value ?? "—"}</span>
              {value === null && <span className="block text-[13px] text-gray-900">{missing}</span>}
            </Cell>
            <Cell align="right">{change ? <span className={changeTones[change.tone]}>{change.text}</span> : "—"}</Cell>
            <Cell>
              {trend ? <Sparkline {...trend} /> : <span className="text-[13px] text-gray-900">Not kept by week</span>}
            </Cell>
            <Cell>
              <Link
                prefetch={false}
                href={page.href} // The hidden words are placed against the link, or they would widen the page when the table scrolls.
                className="relative font-medium text-blue-900 hover:underline"
              >
                Open<span className="sr-only"> {page.name}</span>
              </Link>
            </Cell>
          </TableRow>
        ))}
      </Table>
      {isShort && (
        <Note action={<ReloadButton />}>Some rows are missing, because Everglow didn’t answer for them.</Note>
      )}
    </ChartCard>
  );
};

/**
 * The three numbers of the loop for the same days. Everglow knows invited people for every day, but the other two only
 * for the days that were counted, so the other days are left out of all three.
 */
export const loopOf = (overview: Pick<Overview, "totals" | "days">, growth: Pick<Growth, "days">) => {
  const { newEvents, joins } = overview.totals;
  if (newEvents.value === null || joins.value === null) return null;
  const counted = new Set(overview.days.flatMap(({ day, newEvents: events }) => (events === null ? [] : [day])));
  const invited = growth.days.reduce((sum, one) => (counted.has(one.day) ? sum + one.invited : sum), 0);
  return { events: newEvents.value, joins: joins.value, invited };
};

const LoopCard = async ({ period }: SectionProps) => {
  const [overview, growth] = await Promise.all([
    getOverview(period.from, period.to),
    getGrowth(period.from, period.to),
  ]);
  if (!overview || !growth) return <FailedCard {...cards.loop} />;
  const loop = loopOf(overview, growth);
  if (!loop || loop.events === 0)
    return (
      <ChartCard title={cards.loop.title} description={cards.loop.question}>
        {loop ? (
          <ChartEmpty title="No New Events">The loop starts when someone creates an event.</ChartEmpty>
        ) : (
          <NoNumbers why={notCounted(overview.range)} />
        )}
      </ChartCard>
    );
  const { events, joins, invited } = loop;
  const areNew = share(invited, joins);

  return (
    <ChartCard
      title={cards.loop.title}
      description={cards.loop.question}
      howToRead="Guests Join counts everyone who joined in these days, whenever their event was created. So it differs from Guests per Event above, which looks at galleries that closed."
    >
      <LoopSteps>
        <LoopStep name="Events Created" value={formatValue(events)}>
          {inPeriod(overview.range)}
        </LoopStep>
        <LoopStep
          name="Guests Join"
          value={formatValue(joins)}
          arrow={`${formatValue(joins / events, "decimal")} for each event`}
        >
          through an invite link
        </LoopStep>
        <LoopStep
          name="Invited New Accounts"
          value={formatValue(invited)}
          // Someone can join, delete the account and be missing on one side. Then the share says nothing.
          arrow={areNew !== null && areNew <= 1 ? `${formatValue(areNew, "percent")} are new here` : ""}
        >
          {formatValue(invited / events, "decimal")} for each event
        </LoopStep>
      </LoopSteps>
    </ChartCard>
  );
};

const LoopSkeleton = ({ label }: { label: string }) => (
  <Loading label={`Loading ${label}`}>
    <LoopSteps>
      {["Events Created", "Guests Join", "Invited New Accounts"].map((name, index) => (
        <LoopStep
          key={name}
          name={name}
          value={<Skeleton className="my-2 w-16" />}
          arrow={index === 0 ? undefined : <TextSkeleton length={18} />}
        >
          <TextSkeleton length={35} />
        </LoopStep>
      ))}
    </LoopSteps>
  </Loading>
);

const LoopSteps = ({ children }: { children: ReactNode }) => (
  <div className="@container">
    <ol className="flex flex-col gap-2 @2xl:flex-row @2xl:items-stretch @2xl:gap-0">{children}</ol>
  </div>
);

type LoopStepProps = { name: string; value: ReactNode; /** How it follows from the step before. */ arrow?: ReactNode };

const LoopStep = ({ name, value, arrow, children }: LoopStepProps & { children: ReactNode }) => (
  // Its two parts sit in the row themselves, so that every box gets the same width.
  <li className="contents">
    {arrow !== undefined && (
      <span className="flex flex-none items-center justify-center gap-2 px-3 text-center text-[13px] leading-4.5 text-gray-900 @2xl:w-32 @2xl:flex-col @2xl:gap-1">
        <span className="text-balance">{arrow}</span>
        <Arrow />
      </span>
    )}
    <span className="flex min-w-0 flex-1 flex-col gap-1 rounded-control bg-(--chart-box) p-4">
      <span className="font-medium">{name}</span>
      <span className="text-2xl font-semibold tracking-[-0.04em]">{value}</span>
      <span className="text-[13px] leading-4.5 text-pretty text-gray-900">{children}</span>
    </span>
  </li>
);

/** Only between steps that stand side by side. Below each other, the words between them are enough. */
const Arrow = () => (
  <svg
    aria-hidden="true"
    width="48"
    height="10"
    viewBox="0 0 48 10"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="hidden flex-none @2xl:block"
  >
    <path d="M1 5h45M42 1l4 4-4 4" />
  </svg>
);

type ScreenProps = {
  /** Null while the page itself is loading, which shows the same screen without its numbers. */ period: Period | null;
};

export const BigPictureScreen = ({ period }: ScreenProps) => (
  <>
    <ScreenHeader
      title="Big Picture"
      description="The main numbers about growth, events and limits in one place, to look at once a week. Days run from midnight to midnight in Toronto, up to yesterday."
      period={period}
      freshness={({ from, to }) => <Freshness counted={getOverview(from, to)} />}
    />
    <section className="flex flex-col gap-4">
      <h2 className="text-base font-semibold tracking-[-0.02em]">What the Numbers Say</h2>
      <Part period={period} skeleton={<InsightSkeleton label={cards.alive.title} />}>
        {(current) => <AliveCard period={current} />}
      </Part>
    </section>
    <Part period={period} skeleton={<LoadingChart title={cards.live.title} answer={200} hints={[60]} />}>
      {(current) => <LiveCard period={current} />}
    </Part>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.related.title} answer={105}>
          <TableSkeleton
            label={cards.related.title}
            columns={numberColumns}
            minWidth="min-w-240"
            rows={4}
            rowHeight="h-10"
          />
        </LoadingCard>
      }
    >
      {(current) => <RelatedCard period={current} />}
    </Part>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.loop.title} answer={85} hints={[175]}>
          <LoopSkeleton label={cards.loop.title} />
        </LoadingCard>
      }
    >
      {(current) => <LoopCard period={current} />}
    </Part>
  </>
);
