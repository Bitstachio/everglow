import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty, ReloadButton, TextSkeleton } from "@/components/charts/chart-states";
import { StatTileSkeleton } from "@/components/charts/figure-skeletons";
import { formatValue } from "@/components/charts/format";
import type { Point, Series } from "@/components/charts/points";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { PageLink } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Loading } from "@/components/ui/skeleton";
import { Cell, type Column, RowHeader, Table, TableRow, TableSkeleton } from "@/components/ui/table";
import { getSafetyNumbers, type SafetyNumbers } from "@/features/measure/api";
import {
  ColumnCard,
  FailedCard,
  FailedTile,
  LineCard,
  LoadingCard,
  LoadingChart,
  Part,
} from "@/features/measure/components/charts";
import { ExportButton, ExportSkeleton } from "@/features/measure/components/export-button";
import { Freshness } from "@/features/measure/components/freshness";
import { ScreenHeader } from "@/features/measure/components/screen-header";
import { statusNames, WEEK_DAYS, weekPoints, WEEKS } from "@/features/measure/days";
import { lastDays, type Period } from "@/features/measure/period";
import { aboutCallerWords, reasonName } from "@/features/measure/reasons";
import { changeOf, countOf, inPeriod, medianWords, notCounted, share } from "@/features/measure/words";

type SectionProps = { period: Period };

const tiles = ["Reports per 1,000 Photos", "Median Time to Close", "Closed in Time", "Upheld"];

const cards = {
  weeks: { title: "Reports per Week", question: "How many came in each week, and how they ended." },
  rate: {
    title: "Reports per 1,000 Photos",
    question: "Reports for every 1,000 photos added, so that weeks of different sizes can be compared.",
  },
  time: { title: "Time to Close", question: "How long reports that reached moderators took." },
  reasons: { title: "Reports by Reason", question: "What people report, and how it ended." },
};

const per1000 = (reports: number | null, photos: number | null) => {
  const each = share(reports, photos);
  return each === null ? null : each * 1000;
};

type Outcomes = SafetyNumbers["days"][number]["outcomes"];

const addUp = (rows: Outcomes[]) =>
  rows.reduce(
    (sum, one) => ({
      open: sum.open + one.open,
      removed: sum.removed + one.removed,
      dismissed: sum.dismissed + one.dismissed,
      targetGone: sum.targetGone + one.targetGone,
    }),
    { open: 0, removed: 0, dismissed: 0, targetGone: 0 },
  );

/** Of the reports that someone judged. One whose photo was deleted first says nothing about who was right. */
const upheld = ({ removed, dismissed }: Pick<Outcomes, "removed" | "dismissed">) => share(removed, removed + dismissed);

/** Right now, so it is the same whatever period is picked. */
export const deadlineNote = ({ limitHours, open, overdue }: SafetyNumbers["intimateImages"]) => {
  if (overdue > 0)
    return {
      tone: "red",
      title: "Legal Deadline Missed",
      text: `${countOf(overdue, "report of an intimate image has", "reports of intimate images have")} been open for more than ${limitHours} hours. Decide ${overdue === 1 ? "it" : "them"} now.`,
    } as const;
  if (open > 0)
    return {
      tone: "amber",
      title: "Legal Deadline",
      text: `${countOf(open, "report of an intimate image is", "reports of intimate images are")} open. Decide ${open === 1 ? "it" : "each"} within ${limitHours} hours of when it came in.`,
    } as const;
  return {
    tone: "green",
    title: "No Legal Deadline Running",
    text: `No report of an intimate image is open. Each has to be decided within ${limitHours} hours.`,
  } as const;
};

/** Always one note in one place, so a missed deadline doesn't push the page down when it comes. */
const DeadlineNote = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return <Note action={<ReloadButton />}>Everglow didn’t say whether a legal deadline is running.</Note>;
  const note = deadlineNote(safety.intimateImages);

  return (
    <Note tone={note.tone} title={note.title} action={<PageLink href="/reports">View Reports</PageLink>}>
      {note.text}
    </Note>
  );
};

const Tiles = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return tiles.map((label) => <FailedTile key={label} label={label} />);
  const { totals, platform, days, range } = safety;
  const { filed, photosAdded } = totals;
  const rate = per1000(filed.value, photosAdded.value);
  // Not from byReason, which leaves out the reports about the person looking.
  const all = addUp(days.map((one) => one.outcomes));
  const { medianMinutes, previous } = platform;
  const right = upheld(all);

  return (
    <>
      <StatTile
        label="Reports per 1,000 Photos"
        value={rate === null ? null : formatValue(rate, "decimal")}
        missing={filed.value === null ? notCounted(range).short : "No photos added"}
        aside={changeOf(
          { value: rate, previous: per1000(filed.previous, photosAdded.previous) },
          { more: "bad", as: "decimal" },
        )}
      >
        {filed.value === null
          ? "Reports for every 1,000 photos added."
          : `${countOf(filed.value, "report", "reports")} ${inPeriod(range)}.`}
      </StatTile>
      <StatTile
        label="Median Time to Close"
        value={medianMinutes === null ? null : medianWords(medianMinutes)}
        missing="None decided"
        aside={changeOf(
          {
            value: medianMinutes === null ? null : medianMinutes * 60,
            previous: previous?.medianMinutes == null ? null : previous.medianMinutes * 60,
          },
          { more: "bad", as: "duration" },
        )}
      >
        For reports that reached moderators.
      </StatTile>
      <StatTile
        label="Closed in Time"
        value={
          platform.decided === 0 ? null : `${formatValue(platform.withinGoal)} of ${formatValue(platform.decided)}`
        }
        missing="None decided"
        aside={{ text: formatValue(share(platform.withinGoal, platform.decided) ?? 0, "percent") }}
      >
        Decided by moderators in these days. The goal is every one, within {platform.goalHours} hours.
      </StatTile>
      <StatTile
        label="Upheld"
        value={right === null ? null : formatValue(right, "percent")}
        missing="None decided"
        aside={{ text: `${formatValue(all.removed)} of ${formatValue(all.removed + all.dismissed)}` }}
      >
        Something was removed, by a moderator or an organizer.
      </StatTile>
    </>
  );
};

const weekSeries: Series[] = [
  { key: "removed", name: "Removed", color: "blue" },
  { key: "dismissed", name: "Dismissed", color: "teal" },
  { key: "open", name: "Still Open", color: "orange" },
];

/** The most reports in one week, and which week if only one had that many. */
export const highestWeek = (points: Point[]) => {
  const weeks = points.map(({ label, values }) => ({
    label,
    reports: Object.values(values).reduce<number>((sum, value) => sum + (value ?? 0), 0),
  }));
  const most = Math.max(...weeks.map(({ reports }) => reports));
  if (most === 0) return "";
  const highest = weeks.filter(({ reports }) => reports === most);
  return highest.length === 1
    ? `The most ${most === 1 ? "was" : "were"} ${formatValue(most)}, in the week of ${highest[0]!.label}.`
    : `The most in one week ${most === 1 ? "was" : "were"} ${formatValue(most)}.`;
};

/** What to do about reports that stayed open. */
export const weekAdvice = (points: Point[]) => {
  // The last two weeks may still have open ones. Before that, someone forgot them.
  const forgotten = points.slice(0, -2).filter(({ values }) => (values.open ?? 0) > 0);
  if (forgotten.length === 0) return undefined;
  const open = forgotten.reduce((sum, { values }) => sum + (values.open ?? 0), 0);
  return `${countOf(open, "report is", "reports are")} still open after more than two weeks, the oldest from the week of ${forgotten[0]!.label}. Start with ${open === 1 ? "it" : "those"}.`;
};

/** Nobody judged these, so the chart has no color for them. They are in the numbers above it. */
export const goneWords = (gone: number) => {
  if (gone === 0) return "";
  const are = gone === 1 ? "It is" : "They are";
  return `${countOf(gone, "report was", "reports were")} closed because what was reported is gone. ${are} counted above, but not drawn.`;
};

const WeeksCard = async () => {
  const { from, to } = lastDays(WEEKS * WEEK_DAYS);
  const safety = await getSafetyNumbers(from, to);
  if (!safety) return <FailedCard {...cards.weeks} />;
  const { days } = safety;
  const all = addUp(days.map((one) => one.outcomes));
  const filed = all.open + all.removed + all.dismissed + all.targetGone;
  if (filed === 0)
    return (
      <ChartCard title={cards.weeks.title} description={cards.weeks.question}>
        <ChartEmpty title="No Reports">Nobody reported anything in the last {WEEKS} weeks.</ChartEmpty>
      </ChartCard>
    );
  // Read from the reports themselves, so no day is missing here, whatever the nightly count says.
  const points = weekPoints(
    days.map(({ day, outcomes }) => ({ day, outcomes })),
    ({ outcomes }) => outcomes,
  );

  return (
    <ColumnCard
      {...cards.weeks}
      answer={`${formatValue(filed)} in the last ${WEEKS} weeks, by how ${filed === 1 ? "it" : "they"} ended. ${highestWeek(points)}`}
      empty={notCounted(safety.range)}
      step="Week"
      points={points}
      series={weekSeries}
      height={200}
      howToRead={`Still Open in an older week means that nobody has decided it since. ${goneWords(all.targetGone)}`.trim()}
      whatToDo={weekAdvice(points)}
    />
  );
};

const RateCard = async () => {
  const { from, to } = lastDays(WEEKS * WEEK_DAYS);
  const safety = await getSafetyNumbers(from, to);
  if (!safety) return <FailedCard {...cards.rate} />;
  const weeks = weekPoints(safety.days, ({ filed, photosAdded }) => ({ filed, photosAdded }));

  return (
    <LineCard
      {...cards.rate}
      answer={cards.rate.question}
      empty={
        safety.range.daysCounted > 0
          ? { title: "No Photos Added", text: `Nobody added a photo ${inPeriod(safety.range)}, so there is no rate.` }
          : notCounted(safety.range)
      }
      step="Week"
      points={weeks.map(({ values, state, ...week }) => ({
        ...week,
        values: { rate: per1000(values.filed ?? null, values.photosAdded ?? null) },
        // A week that is short of a day is short of its reports and its photos, so the rate isn't too low.
        state: state === "late" || state === "partial" ? undefined : state,
      }))}
      series={[{ key: "rate", name: "Reports per 1,000 photos", color: "blue" }]}
      format="decimal"
      howToRead="It goes up when people report more, and also when they add fewer photos."
    />
  );
};

const timeLabel = ({ fromHours, toHours }: { fromHours: number; toHours: number | null }) => {
  if (toHours === null) return { label: `Over ${fromHours}h`, name: `Over ${fromHours} hours` };
  if (fromHours === 0) return { label: `Under ${toHours}h`, name: `Up to ${countOf(toHours, "hour", "hours")}` };
  return { label: `${fromHours}–${toHours}h`, name: `${fromHours} to ${toHours} hours` };
};

const TimeCard = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return <FailedCard {...cards.time} />;
  const { decided, withinGoal, goalHours, byHours } = safety.platform;
  if (decided === 0)
    return (
      <ChartCard title={cards.time.title} description={cards.time.question}>
        <ChartEmpty title="Nothing Decided">
          No report that reached moderators was decided in the last {period.days} days.
        </ChartEmpty>
      </ChartCard>
    );
  const missed = decided - withinGoal;

  return (
    <ColumnCard
      {...cards.time}
      empty={notCounted(safety.range)}
      answer={`How long the ${countOf(decided, "report", "reports")} that reached moderators took, in the last ${period.days} days.`}
      step="Time"
      points={byHours.map((row) => ({ ...timeLabel(row), values: { reports: row.reports } }))}
      series={[{ key: "reports", name: "Reports", color: "blue" }]}
      howToRead={`Further left is faster. The last column took longer than the goal of ${goalHours} hours.`}
      whatToDo={
        missed === 0
          ? undefined
          : `${countOf(missed, "report", "reports")} took longer than the goal. Look at when ${missed === 1 ? "it" : "they"} came in and who was there.`
      }
    />
  );
};

const reasonColumns: Column[] = [
  { label: "Reason", width: "w-[36%]" },
  { label: "Filed", width: "w-[16%]", align: "right" },
  { label: "Closed", width: "w-[16%]", align: "right" },
  { label: "Removed", width: "w-[16%]", align: "right" },
  { label: "Upheld", width: "w-[16%]", align: "right" },
];

/** With fewer decided reports than this, one of them moves the share too much. */
const LEAST_DECIDED = 10;

/** The reason whose reports are dismissed the most, when most of them are. */
export const reasonAdvice = (byReason: SafetyNumbers["byReason"]) => {
  const weak = byReason
    .filter((one) => one.removed + one.dismissed >= LEAST_DECIDED && one.dismissed > one.removed)
    .toSorted((one, other) => upheld(one)! - upheld(other)!)[0];
  if (!weak) return undefined;
  return `${formatValue(weak.dismissed)} of ${formatValue(weak.removed + weak.dismissed)} decided “${reasonName(weak.reason)}” reports were dismissed. Read a few to see why.`;
};

const ReasonsCard = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return <FailedCard {...cards.reasons} />;
  const rows = safety.byReason
    .toSorted((one, other) => other.filed - one.filed)
    .map((one) => ({ ...one, name: reasonName(one.reason) }));
  const filed = rows.reduce((sum, one) => sum + one.filed, 0);
  const aboutCaller = aboutCallerWords(safety.aboutCaller);
  if (filed === 0)
    return (
      <ChartCard title={cards.reasons.title} description={cards.reasons.question}>
        <ChartEmpty title="No Reports">
          Nobody reported anything{safety.aboutCaller > 0 && " else"} in the last {period.days} days. {aboutCaller}
        </ChartEmpty>
      </ChartCard>
    );
  const total = { ...addUp(rows), name: "Total", filed };

  return (
    <ChartCard
      title={cards.reasons.title}
      description={`${formatValue(filed)} filed in the last ${period.days} days. Upheld is the share of decided reports where something was removed. ${aboutCaller}`}
      howToRead={`A low Upheld share can mean that people pick that reason without a real problem behind it, or that moderators judge it differently.${total.targetGone > 0 ? " Closed also counts reports about something that was deleted first." : ""}`}
      whatToDo={reasonAdvice(safety.byReason)}
    >
      <Table label={cards.reasons.title} columns={reasonColumns} minWidth="min-w-130">
        {[...rows, total].map((one) => {
          const right = upheld(one);
          const cells = [
            formatValue(one.filed),
            formatValue(one.filed - one.open),
            formatValue(one.removed),
            right === null ? "—" : formatValue(right, "percent"),
          ];
          const Text = one === total ? "strong" : "span";
          return (
            <TableRow key={one.name}>
              <RowHeader>
                <Text className={one === total ? "font-medium" : ""}>{one.name}</Text>
              </RowHeader>
              {cells.map((text, index) => (
                <Cell key={reasonColumns[index + 1]!.label} align="right">
                  <Text className={`tabular-nums ${one === total ? "font-medium" : ""}`}>{text}</Text>
                </Cell>
              ))}
            </TableRow>
          );
        })}
      </Table>
    </ChartCard>
  );
};

const SafetyExport = async ({ period }: SectionProps) => {
  const safety = await getSafetyNumbers(period.from, period.to);
  if (!safety) return null;

  return (
    <ExportButton
      fileName={`safety-${period.from}-to-${period.to}`}
      header={[
        "Day",
        "Status",
        "Reports counted",
        "Photos added",
        "Removed",
        "Dismissed",
        "Still open",
        "Closed because it was gone",
      ]}
      rows={safety.days.map(({ day, status, filed, photosAdded, outcomes }) => [
        day,
        statusNames[status],
        filed,
        photosAdded,
        outcomes.removed,
        outcomes.dismissed,
        outcomes.open,
        outcomes.targetGone,
      ])}
    />
  );
};

type ScreenProps = {
  /** Null while the page itself is loading, which shows the same screen without its numbers. */ period: Period | null;
};

const loadingTiles = tiles.map((label) => <StatTileSkeleton key={label} label={label} length={74} />);

export const SafetyScreen = ({ period }: ScreenProps) => (
  <>
    <ScreenHeader
      title="Safety"
      description="How many reports come in, how they end, and how fast moderators decide them. Days run from midnight to midnight in Toronto, up to yesterday."
      period={period}
      freshness={({ from, to }) => <Freshness counted={getSafetyNumbers(from, to)} />}
    >
      <Part period={period} isInRow skeleton={<ExportSkeleton />}>
        {(current) => <SafetyExport period={current} />}
      </Part>
    </ScreenHeader>
    <Part
      period={period}
      skeleton={
        <Loading label="Loading the legal deadline">
          <Note action={<span className="h-8 w-28.5 pointer-coarse:h-11" />}>
            <TextSkeleton length={125} />
          </Note>
        </Loading>
      }
    >
      {(current) => <DeadlineNote period={current} />}
    </Part>
    <StatRow placeholder={loadingTiles}>
      <Part period={period} isInRow skeleton={loadingTiles}>
        {(current) => <Tiles period={current} />}
      </Part>
    </StatRow>
    <Part
      period={period}
      isFixed
      skeleton={<LoadingChart title={cards.weeks.title} answer={80} hints={[170, 110]} hasLegend />}
    >
      {() => <WeeksCard />}
    </Part>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
      <Part period={period} isFixed skeleton={<LoadingChart title={cards.rate.title} answer={90} hints={[75]} />}>
        {() => <RateCard />}
      </Part>
      <Part
        period={period}
        skeleton={<LoadingChart title={cards.time.title} answer={80} hints={[76, 80]} height={180} />}
      >
        {(current) => <TimeCard period={current} />}
      </Part>
    </div>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.reasons.title} answer={140} hints={[200, 75]}>
          <TableSkeleton
            label={cards.reasons.title}
            columns={reasonColumns}
            minWidth="min-w-130"
            rows={8}
            rowHeight="h-5"
          />
        </LoadingCard>
      }
    >
      {(current) => <ReasonsCard period={current} />}
    </Part>
  </>
);
