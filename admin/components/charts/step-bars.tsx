import { chartColor } from "@/components/charts/chart-colors";
import { formatValue } from "@/components/charts/format";

type Step = { label: string; value: number };

/** The steps after which the most were gone. More than one when they lost equally many, none when nothing was lost. */
export const worstSteps = (steps: Step[]): number[] => {
  const lost = steps.map(({ value }, index) => (index === 0 ? 0 : steps[index - 1]!.value - value));
  const most = Math.max(...lost);
  return most > 0 ? lost.flatMap((count, index) => (count === most ? [index] : [])) : [];
};

/** How many are left after each step. Each one must be part of the one before it. */
export const StepBars = ({ steps }: { steps: Step[] }) => {
  const start = steps[0]!.value;
  const worst = worstSteps(steps);

  return (
    <div className="@container">
      <ol className="grid grid-cols-[minmax(40px,1fr)_auto] gap-3 @xl:grid-cols-[minmax(0,auto)_minmax(40px,1fr)_auto_auto]">
        {steps.map(({ label, value }, index) => {
          const share = start > 0 ? value / start : 0;
          const lost = index === 0 ? 0 : steps[index - 1]!.value - value;
          return (
            <li key={label} className="col-span-full grid grid-cols-subgrid items-center gap-y-0.5">
              <span className="col-span-full min-w-40 @xl:col-span-1">{label}</span>
              <span aria-hidden="true" className="h-5 rounded-r-sm bg-gray-100">
                <span
                  className="block h-full rounded-r-sm keeps-color"
                  style={{ width: `${share * 100}%`, background: chartColor("blue") }}
                />
              </span>
              <span className="text-right tabular-nums">
                {formatValue(value)} · {formatValue(share, "percent")}
              </span>
              <span
                className={`col-start-2 min-w-28 text-right text-[13px] tabular-nums @xl:col-start-4 @xl:text-left ${worst.includes(index) ? "font-medium text-red-900" : "text-gray-900"}`}
              >
                {lost > 0 && `${formatValue(lost)} stopped here`}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
