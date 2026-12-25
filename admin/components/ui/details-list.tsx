import type { ReactNode } from "react";

type Detail = { label: string; value: ReactNode };

type DetailsListProps = {
  details: Detail[];
  /**
   * For a narrow card: under each other, each with its name on the left. The values bring the height of their row, so
   * that one that can be pressed fills it.
   */
  asRows?: boolean;
};

/** Facts about one thing, each with its name above it. As many side by side as fit. */
export const DetailsList = ({ details, asRows = false }: DetailsListProps) =>
  asRows ? (
    <dl className="flex flex-col gap-0.5">
      {details.map(({ label, value }) => (
        <div key={label} className="flex items-start gap-3">
          <dt className="flex min-h-9 w-23 flex-none items-center text-gray-900 pointer-coarse:min-h-11">{label}</dt>
          <dd className="min-w-0 flex-1 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  ) : (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(170px,100%),1fr))] gap-5">
      {details.map(({ label, value }) => (
        <div key={label} className="flex min-w-0 flex-col gap-1">
          <dt className="text-[13px] leading-4.5 text-gray-900">{label}</dt>
          <dd className="wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
