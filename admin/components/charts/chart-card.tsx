"use client";

import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";

type ChartCardProps = {
  title: string;
  /** What the chart shows and what stands out, in words, so nobody has to work it out from the shapes. */
  description: ReactNode;
  /** The same numbers as a ChartTable. Leave it out when every number is already printed beside its mark. */
  table?: ReactNode;
  /** One sentence on what the shapes mean. */
  howToRead?: ReactNode;
  /** What to do about it. Leave it out until there are enough numbers to say. */
  whatToDo?: ReactNode;
  /** In the place of the button for the table while the numbers are on their way. */
  buttonSkeleton?: ReactNode;
  children: ReactNode;
};

export const ChartCard = ({
  title,
  description,
  table,
  buttonSkeleton,
  howToRead,
  whatToDo,
  children,
}: ChartCardProps) => {
  const [asTable, setAsTable] = useState(false);

  return (
    <section className="flex min-w-0 flex-1 break-inside-avoid flex-col gap-5 rounded-card bg-background p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
          <h2 className="text-base font-semibold tracking-[-0.02em]">{title}</h2>
          <p className="text-pretty text-gray-900">{description}</p>
        </div>
        {buttonSkeleton}
        {table && (
          // Its label lines up with the title when it wraps under it.
          <div className="-ml-3">
            <Button variant="tertiary" onClick={() => setAsTable(!asTable)}>
              {asTable ? "View as Chart" : "View as Table"}
            </Button>
          </div>
        )}
      </div>
      {asTable && table ? table : children}
      {(howToRead || whatToDo) && (
        <dl className="mt-auto grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-6 gap-y-4 border-t border-gray-400 pt-4 text-[13px] leading-[19px]">
          {howToRead && <Hint title="How to Read It">{howToRead}</Hint>}
          {whatToDo && <Hint title="What to Do">{whatToDo}</Hint>}
        </dl>
      )}
    </section>
  );
};

const Hint = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="font-semibold">{title}</dt>
    <dd className="text-pretty text-gray-900">{children}</dd>
  </div>
);
