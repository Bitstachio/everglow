import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { ChartCard } from "@/components/charts/chart-card";
import { ChartEmpty, ChartError, ChartSkeleton, ReloadButton, TextSkeleton } from "@/components/charts/chart-states";
import { ChartTable } from "@/components/charts/chart-table";
import { ColumnChart } from "@/components/charts/column-chart";
import type { ValueFormat } from "@/components/charts/format";
import { LineChart } from "@/components/charts/line-chart";
import { hasNumbers, type Point, type Series } from "@/components/charts/points";
import { Steady } from "@/components/charts/steady";
import { LoadBoundary } from "@/components/ui/load-boundary";
import type { Period } from "@/features/measure/period";
import type { EmptyText } from "@/features/measure/words";

/** What a card is called and what it answers. Known before its numbers are, so it stands there from the start. */
export type CardText = { title: string; question: string };

type LoadingCardProps = {
  title: string;
  /** Of the longest answer in words, in letters. */
  answer: number;
  /** The same for How to Read It, and for What to Do when the card can have one. */
  hints?: [howToRead: number, whatToDo?: number];
  /** The shape of what is coming. */
  children: ReactNode;
};

/** A card in its real size, with the name it will have, while its numbers are on their way. */
export const LoadingCard = ({ title, answer, hints = [0], children }: LoadingCardProps) => (
  <ChartCard title={title} description={<TextSkeleton length={answer} />} {...hintsOf(hints)}>
    {children}
  </ChartCard>
);

const hintsOf = ([howToRead, whatToDo = 0]: NonNullable<LoadingCardProps["hints"]>) => ({
  howToRead: howToRead > 0 && <TextSkeleton length={howToRead} />,
  whatToDo: whatToDo > 0 && <TextSkeleton length={whatToDo} />,
});

type LoadingChartProps = Omit<LoadingCardProps, "children"> & { height?: number; hasLegend?: boolean };

/** The same for a ColumnCard or a LineCard, which also have a button for the table. */
export const LoadingChart = ({ title, answer, hints = [0], height, hasLegend }: LoadingChartProps) => (
  <ChartCard
    title={title}
    description={<TextSkeleton length={answer} />}
    buttonSkeleton={
      <span
        aria-hidden="true"
        className="h-8 w-26 rounded-control bg-gray-200 motion-safe:animate-pulse pointer-coarse:h-11"
      />
    }
    {...hintsOf(hints)}
  >
    <ChartSkeleton label={title} height={height} hasLegend={hasLegend} />
  </ChartCard>
);

export const FailedCard = ({ title, question }: CardText) => (
  <ChartCard title={title} description={question}>
    <ChartError />
  </ChartCard>
);

export const FailedTile = ({ label }: { label: string }) => (
  <section className="flex min-w-0 flex-col items-start gap-2 rounded-card bg-background p-5 shadow-card">
    <h2 className="text-gray-900">{label}</h2>
    <p className="flex-1 text-pretty">This number didn’t load.</p>
    <ReloadButton />
  </section>
);

type PartProps = {
  /** Null while the page itself is loading. Then only the skeleton shows, in the place it will have. */
  period: Period | null;
  /** For numbers that don't follow the period, so another one doesn't make them load again. */
  isFixed?: boolean;
  /** For tiles and buttons: the row they are in keeps the room for them. */
  isInRow?: boolean;
  skeleton: ReactNode;
  children: (period: Period) => ReactNode;
};

/** One part of a screen that loads and fails by itself, and never moves what is below it. */
export const Part = ({ period, isFixed = false, isInRow = false, skeleton, children }: PartProps) => {
  // A new key for each period, so old numbers never stand under the new one while it loads. A card says by itself that
  // Everglow didn't answer; the boundary is for what nobody expected.
  const part = period ? (
    <LoadBoundary key={isFixed ? "fixed" : period.days} what="This part">
      <Suspense fallback={skeleton}>{children(period)}</Suspense>
    </LoadBoundary>
  ) : (
    skeleton
  );
  return isInRow ? part : <Steady placeholder={skeleton}>{part}</Steady>;
};

/** In the place of a chart without numbers. When counting failed, it says where to look. */
export const NoNumbers = ({ why: { title, text, isBroken } }: { why: EmptyText }) => (
  <ChartEmpty title={title}>
    {text}
    {isBroken && (
      <>
        {" "}
        See{" "}
        <Link prefetch={false} href="/app-health" className="font-medium text-blue-900 hover:underline">
          App Health
        </Link>
        .
      </>
    )}
  </ChartEmpty>
);

type TimeCardProps = CardText & {
  /** The answer in words. Shown in the place of the question once there are numbers. */
  answer: ReactNode;
  /** Why there is nothing to draw, if there isn't. */
  empty: EmptyText;
  step: "Day" | "Week" | "Time";
  points: Point[];
  series: Series[];
  format?: ValueFormat;
  height?: number;
  howToRead?: ReactNode;
  whatToDo?: ReactNode;
};

/** A chart over time with its table, or a word on why there is nothing in it yet. */
const timeCard = (
  Chart: typeof ColumnChart | typeof LineChart,
  { title, question, answer, empty, step, points, series, format, height, howToRead, whatToDo }: TimeCardProps,
) => {
  if (!hasNumbers(points, series)) {
    return (
      <ChartCard title={title} description={question}>
        <NoNumbers why={empty} />
      </ChartCard>
    );
  }

  return (
    <ChartCard
      title={title}
      description={answer}
      howToRead={howToRead}
      whatToDo={whatToDo}
      table={<ChartTable label={title} step={step} points={points} series={series} format={format} />}
    >
      <Chart label={title} points={points} series={series} format={format} height={height} />
    </ChartCard>
  );
};

/** How much happened in each day or week. */
export const ColumnCard = (props: TimeCardProps) => timeCard(ColumnChart, props);

/** How something stood at the end of each day, or a rate. */
export const LineCard = (props: TimeCardProps) => timeCard(LineChart, props);
