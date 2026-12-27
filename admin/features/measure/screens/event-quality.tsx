import type { ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty } from "@/components/charts/chart-states";
import { BarsSkeleton, StatTileSkeleton, StepsSkeleton } from "@/components/charts/figure-skeletons";
import { formatShare, formatValue } from "@/components/charts/format";
import type { Point } from "@/components/charts/points";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { StepBars, worstSteps } from "@/components/charts/step-bars";
import { type EventNumbers, getEventNumbers } from "@/features/measure/api";
import {
  type CardText,
  ColumnCard,
  FailedCard,
  FailedTile,
  LoadingCard,
  LoadingChart,
  NoNumbers,
  Part,
} from "@/features/measure/components/charts";
import { ExportButton, ExportSkeleton } from "@/features/measure/components/export-button";
import { Freshness } from "@/features/measure/components/freshness";
import { ScreenHeader } from "@/features/measure/components/screen-header";
import { statusNames } from "@/features/measure/days";
import type { Period } from "@/features/measure/period";
import {
  changeOf,
  countOf,
  inPeriod,
  LEAST_GALLERIES,
  notCounted,
  pointsBetween,
  boldWords,
  share,
} from "@/features/measure/words";

type SectionProps = { period: Period };

const tiles = ["Live Events", "Came Alive", "Guests per Event", "On the First Day"];

const cards = {
  steps: { title: "How Events Come Alive", question: "What became of the galleries that closed." },
  invites: {
    title: "When the First Guest Joined",
    question: "The share of events that came alive, by when their first guest joined.",
  },
  size: { title: "Event Size", question: "Open galleries right now, by number of members." },
  arrival: { title: "When Photos Arrive", question: "Share of a gallery’s photos added on each day after it opens." },
};

const Tiles = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return tiles.map((label) => <FailedTile key={label} label={label} />);
  const { totals, range, liveContributors, photoArrival } = events;
  const { closed, live, guests } = totals;
  const alive = share(live.value, closed.value);
  const perEvent = share(guests.value, closed.value);
  const perEventBefore = share(guests.previous, closed.previous);
  const firstDay = share(
    photoArrival.reduce((sum, { byDay }) => sum + (byDay[0] ?? 0), 0),
    photoArrival.reduce((sum, { photos }) => sum + photos, 0),
  );
  const uncounted = notCounted(range).short;
  const none = closed.value === null ? uncounted : "No galleries closed";

  return (
    <>
      <StatTile
        label="Live Events"
        value={live.value === null ? null : formatValue(live.value)}
        missing={uncounted}
        aside={changeOf(live, { more: "good" })}
      >
        At least {liveContributors} people added a photo.
      </StatTile>
      <StatTile
        label="Came Alive"
        value={alive === null ? null : formatValue(alive, "percent")}
        missing={none}
        aside={pointsBetween(alive, share(live.previous, closed.previous), "good")}
      >
        {closed.value === null
          ? "Counted when a gallery closes."
          : `${formatValue(live.value ?? 0)} of ${countOf(closed.value, "gallery", "galleries")} that closed ${inPeriod(range)}.`}
      </StatTile>
      <StatTile
        label="Guests per Event"
        value={perEvent === null ? null : formatValue(perEvent, "decimal")}
        missing={none}
        aside={changeOf({ value: perEvent, previous: perEventBefore }, { more: "good", as: "decimal" })}
      >
        Members who weren’t organizers, when the gallery closed.
      </StatTile>
      <StatTile
        label="On the First Day"
        value={firstDay === null ? null : formatValue(firstDay, "percent")}
        missing={closed.value ? "No photos added" : none}
        aside={{ text: "of photos" }}
      >
        Added the day a gallery opens, for all gallery lengths together.
      </StatTile>
    </>
  );
};

/** A card about closed galleries, or why it is empty. */
const closedGalleriesCard = (card: CardText, { totals, range }: EventNumbers, content: () => ReactNode) => {
  if (totals.closed.value) return content();
  return (
    <ChartCard title={card.title} description={card.question}>
      {totals.closed.value === null ? (
        <NoNumbers why={notCounted(range)} />
      ) : (
        <ChartEmpty title="No Galleries Closed">An event shows up here once its gallery has closed.</ChartEmpty>
      )}
    </ChartCard>
  );
};

const StepsCard = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return <FailedCard {...cards.steps} />;

  return closedGalleriesCard(cards.steps, events, () => {
    const { closed, hadGuest, fiveOrMoreMembers, fiveOrMoreMembersAndLive } = events.steps;
    const steps = [
      { label: "Closed", value: closed },
      { label: "Had a Guest", value: hadGuest },
      { label: "5 or More Members", value: fiveOrMoreMembers },
      { label: `${events.liveContributors} People Added a Photo`, value: fiveOrMoreMembersAndLive },
    ];
    const advice = [
      undefined,
      `${countOf(closed - hadGuest, "event", "events")} never had a guest. Try asking hosts to share the link right after creating an event.`,
      `${countOf(hadGuest - fiveOrMoreMembers, "event", "events")} had a guest but fewer than 5 members. Try reminding hosts to share the link with everyone.`,
      `${countOf(fiveOrMoreMembers - fiveOrMoreMembersAndLive, "event", "events")} had 5 or more members, but fewer than ${events.liveContributors} people added a photo. Try a reminder on the event day.`,
    ];
    const worst = worstSteps(steps);

    return (
      <ChartCard
        title={cards.steps.title}
        description={`What became of the ${countOf(closed, "gallery", "galleries")} that closed ${inPeriod(events.range)}.`}
        howToRead={`Each bar is the events left after that step. ${boldWords(worst)} The last step only counts events with 5 or more members, so it can be lower than Live Events.`}
        whatToDo={worst.length > 0 && advice[worst[0]!]}
      >
        <StepBars steps={steps} />
      </ChartCard>
    );
  });
};

const InvitesCard = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return <FailedCard {...cards.invites} />;

  return closedGalleriesCard(cards.invites, events, () => {
    const { dayBeforeOrEarlier: early, onTheDay, afterOrNever: late } = events.firstGuest;
    const row = (label: string, { galleries, live }: typeof early) => {
      const alive = share(live, galleries);
      return {
        label,
        value: alive ?? 0,
        shown: alive === null ? "None" : `${formatValue(alive, "percent")} of ${formatValue(galleries)}`,
      };
    };

    const comparison = compareInvites(early, late);

    return (
      <ChartCard
        title={cards.invites.title}
        description={cards.invites.question}
        howToRead={`A full bar would mean that all of them came alive. Deleted events aren’t in it. ${comparison.words}`}
        whatToDo={
          comparison.isEarlyHigher &&
          "This doesn’t say why: keen hosts may also be the ones who invite early. Asking all hosts to share the link sooner would show it."
        }
      >
        <BarList
          full={1}
          bars={[row("Day Before or Earlier", early), row("On the Day", onTheDay), row("After, or Never", late)]}
        />
      </ChartCard>
    );
  });
};

type InviteGroup = EventNumbers["firstGuest"]["onTheDay"];

/** How the events with an early first guest did next to the others. Not why. */
export const compareInvites = (early: InviteGroup, late: InviteGroup) => {
  if (Math.min(early.galleries, late.galleries) < LEAST_GALLERIES)
    return { words: "There are too few events to compare the rows.", isEarlyHigher: false };
  if (late.live === 0)
    return { words: "None of the events with a late first guest, or without one, did.", isEarlyHigher: early.live > 0 };
  if (early.live === 0) return { words: "None of the events with an early first guest did.", isEarlyHigher: false };
  const times = early.live / early.galleries / (late.live / late.galleries);
  const rounded = formatValue(times, "decimal");
  const often = rounded === "1" ? "about as often" : `${rounded} times as often`;
  return {
    words: `Events with an early first guest came alive ${often} as those with a late one, or none.`,
    isEarlyHigher: times > 1 && rounded !== "1",
  };
};

const SizeCard = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return <FailedCard {...cards.size} />;
  const { bySize, full } = events.openGalleries;
  const open = bySize.reduce((sum, { galleries }) => sum + galleries, full);
  if (open === 0)
    return (
      <ChartCard title={cards.size.title} description={cards.size.question}>
        <ChartEmpty title="No Open Galleries">A gallery opens when its event starts.</ChartEmpty>
      </ChartCard>
    );

  return (
    <ChartCard
      title={cards.size.title}
      description={`The ${countOf(open, "open gallery", "open galleries")} right now, by number of members.`}
      howToRead={`Full: ${formatValue(full)} of ${formatValue(open)}, or ${formatValue(full / open, "percent")}. A full gallery has reached its own member limit, whatever it is, and is in no other row.`}
    >
      <BarList
        bars={[
          ...bySize.map(({ from, to, galleries }) => ({
            label: to === null ? `${from} or More Members` : `${from}–${to} Members`,
            value: galleries,
          })),
          { label: "Full", value: full },
        ]}
      />
    </ChartCard>
  );
};

const ArrivalCard = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return <FailedCard {...cards.arrival} />;

  return closedGalleriesCard(cards.arrival, events, () => {
    // Galleries of different lengths can't share an axis, so this shows the length with the most photos.
    const most = events.photoArrival.toSorted((one, other) => other.photos - one.photos)[0];
    const isShared = events.photoArrival.filter(({ photos }) => photos === most?.photos).length > 1;
    if (!most || most.photos === 0)
      return (
        <ChartCard title={cards.arrival.title} description={cards.arrival.question}>
          <ChartEmpty title="No Photos">No gallery that ran its full length had a photo in it.</ChartEmpty>
        </ChartCard>
      );
    const points: Point[] = most.byDay.map((photos, index) => ({
      label: `Day ${index + 1}`,
      name: `Day ${index + 1}`,
      values: { photos: photos / most.photos },
    }));

    return (
      <ColumnCard
        {...cards.arrival}
        answer={`${cards.arrival.question} From ${countOf(most.photos, "photo", "photos")} in ${countOf(most.galleries, "gallery", "galleries")} of ${countOf(most.galleryDays, "day", "days")}, ${isShared ? "one of the lengths" : "the length"} with the most photos.`}
        empty={notCounted(events.range)}
        step="Day"
        points={points}
        series={[{ key: "photos", name: "Of all photos", color: "blue" }]}
        format="percent"
        height={190}
        {...arrivalWords(most.byDay, most.galleries)}
      />
    );
  });
};

/** Of the photos. After that a reminder brings little. */
const NEARLY_ALL = 0.9;
const LEAST_PHOTOS = 200;

/** What the days say, and until when a reminder makes sense. Needs at least one photo. */
export const arrivalWords = (byDay: number[], galleries: number) => {
  const all = byDay.reduce((sum, photos) => sum + photos, 0);
  const arrivedBy = (day: number) => byDay.slice(0, day).reduce((sum, photos) => sum + photos, 0) / all;
  const shareBy = (day: number) => formatShare(arrivedBy(day));
  const last = byDay.length;
  if (last === 1) return { howToRead: "The gallery is open for one day, so everything arrives on it." };

  const day = byDay.findIndex((_, index) => arrivedBy(index + 1) >= NEARLY_ALL) + 1;
  if (day === 1) return { howToRead: `${shareBy(1)} arrive on the first day.` };
  if (last === 2) return { howToRead: `${shareBy(1)} arrive on the first day, and the rest on the second.` };
  if (day === 2) return { howToRead: `${shareBy(2)} arrive in the first 2 days.` };
  // By the last day everything is there, which says nothing.
  if (day === last)
    return {
      howToRead: `${shareBy(2)} arrive in the first 2 days, and ${formatShare(byDay[last - 1]! / all)} on the last one.`,
    };

  const howToRead = `${shareBy(2)} arrive in the first 2 days, and ${shareBy(day)} by day ${day}.`;
  if (all < LEAST_PHOTOS || galleries < LEAST_GALLERIES) return { howToRead };
  const later = byDay.slice(day).reduce((sum, photos) => sum + photos, 0);
  return {
    howToRead,
    whatToDo: `Send any reminder by day ${day}. ${later === 0 ? "No photos arrive" : `Only ${formatShare(later / all)} of the photos arrive`} later.`,
  };
};

const EventQualityExport = async ({ period }: SectionProps) => {
  const events = await getEventNumbers(period.from, period.to);
  if (!events) return null;

  return (
    <ExportButton
      fileName={`event-quality-${period.from}-to-${period.to}`}
      header={["Day", "Status", "Galleries closed", "Came alive"]}
      rows={events.days.map((one) => [one.day, statusNames[one.status], one.closed, one.live])}
    />
  );
};

type ScreenProps = {
  /** Null while the page itself is loading, which shows the same screen without its numbers. */ period: Period | null;
};

const loadingTiles = tiles.map((label) => <StatTileSkeleton key={label} label={label} length={75} />);

export const EventQualityScreen = ({ period }: ScreenProps) => (
  <>
    <ScreenHeader
      title="Event Quality"
      description="How many events turn into shared albums, and where the others stop. An event counts once its gallery has closed. Days run from midnight to midnight in Toronto, up to yesterday."
      period={period}
      freshness={({ from, to }) => <Freshness counted={getEventNumbers(from, to)} />}
    >
      <Part period={period} isInRow skeleton={<ExportSkeleton />}>
        {(current) => <EventQualityExport period={current} />}
      </Part>
    </ScreenHeader>
    <StatRow placeholder={loadingTiles}>
      <Part period={period} isInRow skeleton={loadingTiles}>
        {(current) => <Tiles period={current} />}
      </Part>
    </StatRow>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.steps.title} answer={85} hints={[190, 110]}>
          <StepsSkeleton label={cards.steps.title} rows={4} />
        </LoadingCard>
      }
    >
      {(current) => <StepsCard period={current} />}
    </Part>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.invites.title} answer={70} hints={[180, 130]}>
            <BarsSkeleton label={cards.invites.title} rows={3} />
          </LoadingCard>
        }
      >
        {(current) => <InvitesCard period={current} />}
      </Part>
      <Part
        period={period}
        skeleton={
          <LoadingCard title={cards.size.title} answer={60} hints={[115]}>
            <BarsSkeleton label={cards.size.title} rows={5} />
          </LoadingCard>
        }
      >
        {(current) => <SizeCard period={current} />}
      </Part>
    </div>
    <Part
      period={period}
      skeleton={<LoadingChart title={cards.arrival.title} answer={145} hints={[55, 75]} height={190} />}
    >
      {(current) => <ArrivalCard period={current} />}
    </Part>
  </>
);
