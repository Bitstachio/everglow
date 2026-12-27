import type { ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty } from "@/components/charts/chart-states";
import { BarsSkeleton, StatTileSkeleton } from "@/components/charts/figure-skeletons";
import { formatValue } from "@/components/charts/format";
import type { Series } from "@/components/charts/points";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { Cell, type Column, RowHeader, Table, TableRow, TableSkeleton } from "@/components/ui/table";
import { getPlans, type Plans } from "@/features/measure/api";
import {
  type CardText,
  ColumnCard,
  FailedCard,
  FailedTile,
  LineCard,
  LoadingCard,
  LoadingChart,
  NoNumbers,
  Part,
} from "@/features/measure/components/charts";
import { ExportButton, ExportSkeleton } from "@/features/measure/components/export-button";
import { Freshness } from "@/features/measure/components/freshness";
import { ScreenHeader } from "@/features/measure/components/screen-header";
import { measuredPoints, statusNames, WEEK_DAYS, weekPoints, WEEKS } from "@/features/measure/days";
import { allRefusals } from "@/features/measure/limits";
import { lastDays, type Period, shortDay } from "@/features/measure/period";
import { changeOf, countOf, inPeriod, listOf, notCounted, notMeasured } from "@/features/measure/words";

type SectionProps = { period: Period };

const tiles = ["Refused Requests", "Storage Used", "Average per Gallery"];

const cards = {
  limits: {
    title: "Refused Requests per Week",
    question: "How often Everglow refused a request because of a limit, each week.",
  },
  fullness: { title: "Storage per Gallery", question: "How full galleries were when they closed." },
  lengths: { title: "Gallery Length", question: "How long hosts keep their galleries open." },
  stored: { title: "Storage Used per Day", question: "Every original photo, at the end of each day." },
  freed: { title: "Storage Freed per Week", question: "How much the galleries that closed each week had held." },
  size: { title: "Storage by Event Size", question: "Galleries that closed, grouped by members." },
};

const Tiles = async ({ period }: SectionProps) => {
  const plans = await getPlans(period.from, period.to);
  if (!plans) return tiles.map((label) => <FailedTile key={label} label={label} />);
  const { refusals, range, storage, storageBefore, closedGalleries } = plans;
  const hits = allRefusals(refusals);
  const { averageBytes, medianBytes, galleries } = closedGalleries;

  return (
    <>
      <StatTile
        label="Refused Requests"
        value={hits.value === null ? null : formatValue(hits.value)}
        missing={notCounted(range).short}
        aside={changeOf(hits, { more: "neither", as: "count" })}
      >
        Requests Everglow refused{hits.value !== null && ` ${inPeriod(range)}`}. The app stops people earlier where it
        can, so the real number can be higher.
      </StatTile>
      <StatTile
        label="Storage Used"
        value={storage && formatValue(storage.photoBytes, "bytes")}
        missing={notMeasured(range).short}
        aside={changeOf(
          { value: storage?.photoBytes ?? null, previous: storageBefore?.photoBytes ?? null },
          { more: "neither", as: "bytes" },
        )}
      >
        {storage
          ? `Every original at the end of ${shortDay(storage.day)}, with ${countOf(storage.openEvents, "gallery", "galleries")} open.`
          : "Every original that Everglow keeps."}{" "}
        Closed galleries only keep photos that a report, a review or a suspension needs.
      </StatTile>
      <StatTile
        label="Average per Gallery"
        value={averageBytes === null ? null : formatValue(averageBytes, "bytes")}
        missing={range.daysCounted === 0 ? notCounted(range).short : "No galleries closed"}
      >
        When it closed.
        {medianBytes !== null &&
          galleries > 1 &&
          ` Half of all galleries held ${formatValue(medianBytes, "bytes")} or less.`}
      </StatTile>
    </>
  );
};

const limitSeries: Series[] = [
  { key: "activeEvents", name: "Active Events", color: "blue" },
  { key: "eventStorage", name: "Storage", color: "teal" },
  { key: "eventMembers", name: "Members", color: "orange" },
];

const LimitsCard = async () => {
  const { from, to } = lastDays(WEEKS * WEEK_DAYS);
  const weeks = await getPlans(from, to);
  if (!weeks) return <FailedCard {...cards.limits} />;
  const refused = allRefusals(weeks.refusals).value ?? 0;

  return (
    <ColumnCard
      {...cards.limits}
      answer={`Everglow refused ${countOf(refused, "request", "requests")} because of a limit ${inPeriod(weeks.range)}.`}
      empty={notCounted(weeks.range)}
      step="Week"
      points={weekPoints(weeks.days, ({ activeEvents, eventStorage, eventMembers }) => ({
        activeEvents,
        eventStorage,
        eventMembers,
      }))}
      series={limitSeries}
      height={220}
      howToRead="Only requests that reached Everglow are counted. Where it can, the app says that a limit is reached before it sends one, and those people aren’t in here, so the real numbers can be higher. By how much differs for each limit, so this can’t tell which one people run into most. One person who tries five times counts as five."
    />
  );
};

/** A card about closed galleries, or why it is empty. */
const closedGalleriesCard = (card: CardText, { range, closedGalleries }: Plans, content: () => ReactNode) => {
  if (closedGalleries.galleries > 0) return content();
  return (
    <ChartCard title={card.title} description={card.question}>
      {range.daysCounted === 0 ? (
        <NoNumbers why={notCounted(range)} />
      ) : (
        <ChartEmpty title="No Galleries Closed">A gallery shows up here once it has closed.</ChartEmpty>
      )}
    </ChartCard>
  );
};

/** Percent of its own space. */
const NEARLY_FULL = 75;

const FullnessCard = async ({ period }: SectionProps) => {
  const plans = await getPlans(period.from, period.to);
  if (!plans) return <FailedCard {...cards.fullness} />;

  return closedGalleriesCard(cards.fullness, plans, () => {
    const { byShareOfLimit, withoutLimit, galleries } = plans.closedGalleries;
    const nearlyFull = byShareOfLimit
      .filter(({ fromPercent }) => fromPercent >= NEARLY_FULL)
      .reduce((sum, one) => sum + one.galleries, 0);

    return (
      <ChartCard
        title={cards.fullness.title}
        description={`How much of its space each gallery had used when it closed. ${countOf(galleries, "gallery", "galleries")} closed ${inPeriod(plans.range)}.`}
        howToRead={`Each gallery is measured against its own limit, extra storage included. ${formatValue(nearlyFull)} of ${formatValue(galleries)} used ${NEARLY_FULL}% or more.${withoutLimit > 0 ? ` ${countOf(withoutLimit, "gallery without a limit isn’t", "galleries without a limit aren’t")} in it.` : ""}`}
      >
        <BarList
          bars={byShareOfLimit.map((one) => ({
            label:
              one.toPercent === null
                ? `${one.fromPercent}% or More`
                : one.fromPercent === 0
                  ? `Under ${one.toPercent}%`
                  : `${one.fromPercent}–${one.toPercent}%`,
            value: one.galleries,
          }))}
        />
      </ChartCard>
    );
  });
};

export const pickedWords = (events: number, days: number) =>
  `What hosts picked for the ${countOf(events, "event", "events")} created in the last ${days} days that still ${events === 1 ? "exists" : "exist"}.`;

/** The length that most hosts picked, or all of them when several were picked equally often. */
export const favoriteWords = (lengths: Plans["galleryLengths"]) => {
  const most = Math.max(...lengths.map(({ events }) => events));
  const favorites = lengths
    .filter(({ events }) => events === most)
    .map(({ days }) => (days === null ? "never closing" : countOf(days, "day", "days")));
  const names = listOf(favorites);
  return `${names[0]!.toUpperCase()}${names.slice(1)} ${favorites.length === 1 ? "is the most common choice" : "are the most common choices"}.`;
};

const LengthsCard = async ({ period }: SectionProps) => {
  const plans = await getPlans(period.from, period.to);
  if (!plans) return <FailedCard {...cards.lengths} />;
  const { galleryLengths } = plans;
  const all = galleryLengths.reduce((sum, { events }) => sum + events, 0);
  const nameOf = ({ days }: { days: number | null }) => (days === null ? "Never Closes" : countOf(days, "Day", "Days"));

  return (
    <ChartCard
      title={cards.lengths.title}
      description={
        all === 0 ? cards.lengths.question : `${pickedWords(all, period.days)} ${favoriteWords(galleryLengths)}`
      }
    >
      {all === 0 ? (
        <ChartEmpty title="No New Events">Nobody created an event in these days.</ChartEmpty>
      ) : (
        <BarList bars={galleryLengths.map((one) => ({ label: nameOf(one), value: one.events }))} />
      )}
    </ChartCard>
  );
};

const StoredCard = async ({ period }: SectionProps) => {
  const plans = await getPlans(period.from, period.to);
  if (!plans) return <FailedCard {...cards.stored} />;
  const { storage, storageBefore, days, range } = plans;
  const change = storage && storageBefore && storage.photoBytes - storageBefore.photoBytes;

  return (
    <LineCard
      {...cards.stored}
      answer={
        storage &&
        `${formatValue(storage.photoBytes, "bytes")} of originals at the end of ${shortDay(storage.day)}${
          change
            ? `, ${formatValue(Math.abs(change), "bytes")} ${change > 0 ? "more" : "less"} than on ${shortDay(storageBefore.day)}`
            : ""
        }.`
      }
      empty={notMeasured(range)}
      step="Day"
      points={measuredPoints(days, "stored", (one) => one.photoBytes)}
      series={[{ key: "stored", name: "Stored", color: "blue" }]}
      format="bytes"
      howToRead="Only originals are counted. The line is flat when as much is removed as people add."
    />
  );
};

const FreedCard = async () => {
  const { from, to } = lastDays(WEEKS * WEEK_DAYS);
  const plans = await getPlans(from, to);
  if (!plans) return <FailedCard {...cards.freed} />;
  const freed = plans.days.reduce((sum, { freedBytes }) => sum + (freedBytes ?? 0), 0);

  return (
    <ColumnCard
      {...cards.freed}
      answer={`Galleries that closed ${inPeriod(plans.range)} had held ${formatValue(freed, "bytes")}.`}
      empty={notCounted(plans.range)}
      step="Week"
      points={weekPoints(plans.days, ({ freedBytes }) => ({ freed: freedBytes }))}
      series={[{ key: "freed", name: "Freed", color: "blue" }]}
      format="bytes"
      height={200}
      howToRead="Photos are removed when a gallery closes. Those that a report, a review or a suspension needs stay longer, though they are counted here."
    />
  );
};

const sizeColumns: Column[] = [
  { label: "Members", width: "w-[40%]" },
  { label: "Galleries", width: "w-[30%]", align: "right" },
  { label: "Average", width: "w-[30%]", align: "right" },
];

const SizeCard = async ({ period }: SectionProps) => {
  const plans = await getPlans(period.from, period.to);
  if (!plans) return <FailedCard {...cards.size} />;

  return closedGalleriesCard(cards.size, plans, () => {
    const { bySize, galleries, averageBytes } = plans.closedGalleries;
    const average = (bytes: number | null) => (bytes === null ? "—" : formatValue(bytes, "bytes"));

    return (
      <ChartCard
        title={cards.size.title}
        description={`The galleries that closed ${inPeriod(plans.range)}, grouped by members, and what each held on average.`}
      >
        <Table label={cards.size.title} columns={sizeColumns} minWidth="min-w-72">
          {bySize.map((one) => (
            <TableRow key={one.from}>
              <RowHeader>{one.to === null ? `${one.from} or More` : `${one.from}–${one.to}`}</RowHeader>
              <Cell align="right">{formatValue(one.galleries)}</Cell>
              <Cell align="right">{average(one.averageBytes)}</Cell>
            </TableRow>
          ))}
          <TableRow>
            <RowHeader>
              <strong className="font-medium">All</strong>
            </RowHeader>
            <Cell align="right">
              <strong className="font-medium">{formatValue(galleries)}</strong>
            </Cell>
            <Cell align="right">
              <strong className="font-medium">{average(averageBytes)}</strong>
            </Cell>
          </TableRow>
        </Table>
      </ChartCard>
    );
  });
};

const PlansExport = async ({ period }: SectionProps) => {
  const plans = await getPlans(period.from, period.to);
  if (!plans) return null;

  return (
    <ExportButton
      fileName={`plans-and-storage-${period.from}-to-${period.to}`}
      header={[
        "Day",
        "Status",
        "Refused for active events",
        "Refused for storage",
        "Refused for members",
        "Bytes freed",
        "Bytes stored",
      ]}
      rows={plans.days.map((one) => [
        one.day,
        statusNames[one.status],
        one.activeEvents,
        one.eventStorage,
        one.eventMembers,
        one.freedBytes,
        one.photoBytes,
      ])}
    />
  );
};

type ScreenProps = {
  /** Null while the page itself is loading, which shows the same screen without its numbers. */ period: Period | null;
};

const loadingTiles = tiles.map((label) => <StatTileSkeleton key={label} label={label} length={145} />);

export const PlansScreen = ({ period }: ScreenProps) => (
  <>
    <ScreenHeader
      title="Plans and Storage"
      description="How much space galleries take, how often a limit makes Everglow refuse a request, and how long hosts keep their galleries open. Days run from midnight to midnight in Toronto, up to yesterday."
      period={period}
      freshness={({ from, to }) => <Freshness counted={getPlans(from, to)} />}
    >
      <Part period={period} isInRow skeleton={<ExportSkeleton />}>
        {(current) => <PlansExport period={current} />}
      </Part>
    </ScreenHeader>
    <StatRow placeholder={loadingTiles}>
      <Part period={period} isInRow skeleton={loadingTiles}>
        {(current) => <Tiles period={current} />}
      </Part>
    </StatRow>
    <Part
      period={period}
      isFixed
      skeleton={<LoadingChart title={cards.limits.title} answer={90} hints={[330]} height={220} hasLegend />}
    >
      {() => <LimitsCard />}
    </Part>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.fullness.title} answer={115} hints={[145]}>
            <BarsSkeleton label={cards.fullness.title} rows={5} />
          </LoadingCard>
        }
      >
        {(current) => <FullnessCard period={current} />}
      </Part>
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.size.title} answer={115}>
            <TableSkeleton
              label={cards.size.title}
              columns={sizeColumns}
              minWidth="min-w-72"
              rows={4}
              rowHeight="h-5"
            />
          </LoadingCard>
        }
      >
        {(current) => <SizeCard period={current} />}
      </Part>
    </div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
      <Part period={period} skeleton={<LoadingChart title={cards.stored.title} answer={80} hints={[105]} />}>
        {(current) => <StoredCard period={current} />}
      </Part>
      <Part period={period} isFixed skeleton={<LoadingChart title={cards.freed.title} answer={85} hints={[140]} />}>
        {() => <FreedCard />}
      </Part>
    </div>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.lengths.title} answer={125}>
          <BarsSkeleton label={cards.lengths.title} rows={4} />
        </LoadingCard>
      }
    >
      {(current) => <LengthsCard period={current} />}
    </Part>
  </>
);
