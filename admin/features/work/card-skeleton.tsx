import { Card } from "@/components/ui/card";
import { Loading, Skeleton } from "@/components/ui/skeleton";

type LinesProps = {
  /** What is on its way, to end a sentence: "Loading Comments". */
  of: string;
  /** The width of each line. */
  lines: string[];
};

/** What a card holds, while it is on its way. */
export const LinesSkeleton = ({ of, lines }: LinesProps) => (
  <Loading label={`Loading ${of}`}>
    <div className="flex flex-col gap-4">
      {lines.map((width, index) => (
        <Skeleton key={index} className={width} />
      ))}
    </div>
  </Loading>
);

/** A whole card that already says what it will hold. */
export const CardSkeleton = ({ title, lines }: { title: string; lines: string[] }) => (
  <Card title={title}>
    <LinesSkeleton of={title} lines={lines} />
  </Card>
);
