import { BarList } from "@/components/charts/bar-list";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty } from "@/components/charts/chart-states";
import { BarsSkeleton, StatTileSkeleton, StepsSkeleton } from "@/components/charts/figure-skeletons";
import { formatValue } from "@/components/charts/format";
import type { Series } from "@/components/charts/points";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { StepBars, worstSteps } from "@/components/charts/step-bars";
import { getGrowth, type Growth } from "@/features/measure/api";
import {
  ColumnCard,
  FailedCard,
  FailedTile,
  LoadingCard,
  LoadingChart,
  Part,
} from "@/features/measure/components/charts";
import { ExportButton, ExportSkeleton } from "@/features/measure/components/export-button";
import { Freshness } from "@/features/measure/components/freshness";
import { ScreenHeader } from "@/features/measure/components/screen-header";
import { WEEK_DAYS, weekPoints, WEEKS } from "@/features/measure/days";
import { lastDays, type Period } from "@/features/measure/period";
import {
  changeOf,
  countOf,
  inPeriod,
  LEAST_PEOPLE,
  notCounted,
  pointsBetween,
  boldWords,
  share,
} from "@/features/measure/words";

type SectionProps = { period: Period };

const tiles = ["New Accounts", "Invited by Someone", "Invited Accounts per Event"];

const cards = {
  weeks: {
    title: "New Accounts per Week",
    question: "How many new accounts were invited, and how many came on their own.",
  },
  steps: { title: "From Sign-Up to First Event", question: "How far new accounts have come." },
  first: { title: "What New Accounts Do First", question: "Whether new accounts join an event or start their own." },
};

const Tiles = async ({ period }: SectionProps) => {
  const growth = await getGrowth(period.from, period.to);
  if (!growth) return tiles.map((label) => <FailedTile key={label} label={label} />);
  const { totals, range, firstSteps, previousFirstSteps } = growth;
  const invited = share(firstSteps.invited, firstSteps.accounts);
  // The accounts cover every day of the period, so the events have to as well.
  const perEvent = range.daysCounted === range.days ? share(firstSteps.invited, totals.newEvents.value) : null;
  const change = changeOf(totals.newAccounts, { more: "good" });

  return (
    <>
      <StatTile
        label="New Accounts"
        value={totals.newAccounts.value === null ? null : formatValue(totals.newAccounts.value)}
        missing={notCounted(range).short}
        aside={change}
      >
        {totals.newAccounts.value === null ? "People who joined." : `Joined ${inPeriod(range)}.`}
        {change && ` Compared with the ${range.days} days before.`}
      </StatTile>
      <StatTile
        label="Invited by Someone"
        value={invited === null ? null : formatValue(invited, "percent")}
        missing="No new accounts"
        aside={{ text: `${formatValue(firstSteps.invited)} of ${formatValue(firstSteps.accounts)}` }}
      >
        Their first event was someone else’s. {comparedWithBefore(firstSteps, previousFirstSteps, range.days)}
      </StatTile>
      <StatTile
        label="Invited Accounts per Event"
        value={perEvent === null ? null : formatValue(perEvent, "decimal")}
        missing={missingEvents(range)}
      >
        {perEvent === null && range.daysCounted < range.days
          ? `Invited accounts for each event created. It needs all ${range.days} days to be counted.`
          : "Invited accounts for each event created."}
      </StatTile>
    </>
  );
};

/** Why there is no number of accounts for each event. */
const missingEvents = (range: Growth["range"]) => {
  if (range.daysCounted === range.days) return "No new events";
  const isNew = range.collectedFrom === null || range.collectedFrom > range.from;
  return isNew ? "Not enough days yet" : "Not every day was counted";
};

const comparedWithBefore = (now: Growth["firstSteps"], before: Growth["firstSteps"], days: number) => {
  if (Math.min(now.accounts, before.accounts) < LEAST_PEOPLE) return null;
  const change = pointsBetween(share(now.invited, now.accounts), share(before.invited, before.accounts), "good");
  if (!change) return null;
  if (change.text === "No change") return `The same share as in the ${days} days before.`;
  return `${change.text} against the ${days} days before.`;
};

const invitedOrNot: Series[] = [
  { key: "invited", name: "Invited", color: "blue" },
  { key: "alone", name: "On Their Own", color: "orange" },
];

const WeeksCard = async () => {
  // Always the same weeks, so the picture doesn't change with the period of the page.
  const { from, to } = lastDays(WEEKS * WEEK_DAYS);
  const growth = await getGrowth(from, to);
  if (!growth) return <FailedCard {...cards.weeks} />;
  const total = growth.firstSteps.accounts;

  if (total === 0) return <NobodyNew {...cards.weeks} />;

  return (
    <ColumnCard
      {...cards.weeks}
      answer={`${invitedWords(growth.firstSteps)} ${inviteTrend(growth.days)}`}
      empty={notCounted(growth.range)}
      step="Week"
      points={weekPoints(growth.days, ({ invited, created, neither }) => ({ invited, alone: created + neither }))}
      series={invitedOrNot}
      height={220}
      howToRead="Invited: the first event they are in is someone else’s. On Their Own: everyone else, whether they created an event or are in none. Deleted accounts aren’t counted."
    />
  );
};

export const invitedWords = ({ invited, accounts }: Pick<Growth["firstSteps"], "invited" | "accounts">) =>
  `${formatValue(invited)} of the ${formatValue(accounts)} who joined in the last ${WEEKS} weeks ${invited === 1 ? "was" : "were"} invited.`;

/** Compares the first third of the weeks with the last. Empty while there is too little to compare. */
export const inviteTrend = (days: Growth["days"]) => {
  const third = Math.floor(days.length / 3);
  const shareIn = (part: Growth["days"]) => {
    const invited = part.reduce((sum, one) => sum + one.invited, 0);
    const all = part.reduce((sum, one) => sum + one.invited + one.created + one.neither, 0);
    return all < LEAST_PEOPLE ? null : formatValue(invited / all, "percent");
  };
  const before = shareIn(days.slice(0, third));
  const now = shareIn(days.slice(-third));
  if (before === null || now === null) return "";

  const weeks = third / WEEK_DAYS;
  return before === now
    ? `The share was ${now} in the first ${weeks} weeks and in the last ${weeks}.`
    : `The share went from ${before} in the first ${weeks} weeks to ${now} in the last ${weeks}.`;
};

const NobodyNew = ({ title, question }: { title: string; question: string }) => (
  <ChartCard title={title} description={question}>
    <ChartEmpty title="No New Accounts">Nobody who still has an account joined in these days.</ChartEmpty>
  </ChartCard>
);

export const progressWords = (accounts: number, days: number) =>
  accounts === 1
    ? `How far the 1 account made in the last ${days} days has come.`
    : `How far the ${formatValue(accounts)} accounts made in the last ${days} days have come.`;

const StepsCard = async ({ period }: SectionProps) => {
  const growth = await getGrowth(period.from, period.to);
  if (!growth) return <FailedCard {...cards.steps} />;
  const { accounts, onboarded, inAnEvent } = growth.firstSteps;
  if (accounts === 0) return <NobodyNew {...cards.steps} />;

  const steps = [
    { label: "Signed Up", value: accounts },
    { label: "Finished Onboarding", value: onboarded },
    { label: "In an Event", value: inAnEvent },
  ];
  const advice = [
    undefined,
    `${countOf(accounts - onboarded, "person hasn’t", "people haven’t")} picked a name and username. Go through that screen yourself to see where someone could get stuck.`,
    `${countOf(onboarded - inAnEvent, "person has a name but is", "people have a name but are")} in no event. Check how easy it is to start one or to open an invite link.`,
  ];
  const worst = worstSteps(steps);

  return (
    <ChartCard
      title={cards.steps.title}
      description={`${progressWords(accounts, period.days)} Deleted ones aren’t in it, so it can be fewer than New Accounts above.`}
      howToRead={`Each bar is who’s left. ${boldWords(worst)}`.trim()}
      whatToDo={worst.length > 0 && advice[worst[0]!]}
    >
      <StepBars steps={steps} />
    </ChartCard>
  );
};

const FirstCard = async ({ period }: SectionProps) => {
  const growth = await getGrowth(period.from, period.to);
  if (!growth) return <FailedCard {...cards.first} />;
  const { accounts, invited, created, neither } = growth.firstSteps;
  if (accounts === 0) return <NobodyNew {...cards.first} />;

  return (
    <ChartCard
      title={cards.first.title}
      description={
        accounts === 1
          ? "The first thing that account did."
          : `The first thing each of the ${formatValue(accounts)} did.`
      }
      howToRead="“Neither Yet” is in no event now: they never joined one, left it, or it was deleted."
    >
      <BarList
        bars={[
          { label: "Joined by Invite", value: invited },
          { label: "Created an Event", value: created },
          { label: "Neither Yet", value: neither },
        ]}
      />
    </ChartCard>
  );
};

/** The numbers of the page by day. Nothing while they load or when they fail: there is nothing to save. */
const GrowthExport = async ({ period }: SectionProps) => {
  const growth = await getGrowth(period.from, period.to);
  if (!growth) return null;

  return (
    <ExportButton
      fileName={`growth-${period.from}-to-${period.to}`}
      header={["Day", "Joined by invite", "Created an event", "Neither yet"]}
      rows={growth.days.map((one) => [one.day, one.invited, one.created, one.neither])}
    />
  );
};

type ScreenProps = {
  /** Null while the page itself is loading, which shows the same screen without its numbers. */ period: Period | null;
};

const loadingTiles = tiles.map((label) => <StatTileSkeleton key={label} label={label} length={80} />);

export const GrowthScreen = ({ period }: ScreenProps) => (
  <>
    <ScreenHeader
      title="Growth"
      description="Where new accounts come from, and how many get to a first event. Days run from midnight to midnight in Toronto, up to yesterday."
      period={period}
      freshness={({ from, to }) => <Freshness live={getGrowth(from, to)} />}
    >
      <Part period={period} isInRow skeleton={<ExportSkeleton />}>
        {(current) => <GrowthExport period={current} />}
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
      skeleton={<LoadingChart title={cards.weeks.title} answer={140} hints={[165]} height={220} hasLegend />}
    >
      {() => <WeeksCard />}
    </Part>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.steps.title} answer={140} hints={[75, 130]}>
          <StepsSkeleton label={cards.steps.title} rows={3} />
        </LoadingCard>
      }
    >
      {(current) => <StepsCard period={current} />}
    </Part>
    <Part
      period={period}
      skeleton={
        <LoadingCard title={cards.first.title} answer={40} hints={[85]}>
          <BarsSkeleton label={cards.first.title} rows={3} />
        </LoadingCard>
      }
    >
      {(current) => <FirstCard period={current} />}
    </Part>
  </>
);
