import type { Point, PointState } from "@/components/charts/points";

/** Gaps fill the height of the plot. A real number that may be low keeps its column and gets a line under it. */
export const patterns: Record<PointState, string> = {
  before: "keeps-color bg-gray-100",
  missing:
    "keeps-color bg-[repeating-linear-gradient(135deg,var(--color-gray-500)_0_1px,transparent_1px_6px)] bg-background",
  late: "keeps-color bg-gray-900",
  partial: "keeps-color bg-[repeating-linear-gradient(90deg,var(--color-gray-900)_0_3px,transparent_3px_6px)]",
};

export const stateNotes: Record<PointState, string> = {
  before: "Before counting started",
  missing: "Not counted",
  late: "Counted later, so it can be a little low",
  partial: "Not complete, so it is too low",
};

/** What the marks for gaps mean. Lists only the ones this chart has, so most charts have none. */
export const StateKey = ({ points }: { points: Point[] }) => {
  const present = (["before", "missing", "late", "partial"] as const).filter((state) =>
    points.some((point) => point.state === state),
  );
  if (present.length === 0) return null;

  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] leading-4.5 text-gray-900">
      {present.map((state) => (
        <li key={state} className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`w-3.5 ${patterns[state]} ${state === "before" || state === "missing" ? "h-3.5 rounded-[2px] ring-1 ring-gray-500" : "h-0.5"}`}
          />
          {stateNotes[state]}
        </li>
      ))}
    </ul>
  );
};
