import type { ReactNode } from "react";
import { Steady } from "@/components/charts/steady";

const tones = { good: "text-green-900", bad: "text-red-900", plain: "text-gray-900" };

type StatTileProps = {
  label: string;
  /** Already formatted. Null when it wasn't measured. */
  value: string | null;
  /** Beside the number, such as "+14%" or "391 of 612". Good or bad is whether the change is welcome, not its sign. */
  aside?: { text: string; tone?: keyof typeof tones };
  /** Why there is no value, next to the dash. */
  missing?: string;
  /** What the number counts, and over how long. */
  children: ReactNode;
};

/** One number that matters by itself. */
export const StatTile = ({ label, value, aside, missing = "No number", children }: StatTileProps) => (
  <section className="flex min-w-0 flex-col gap-2 rounded-card bg-background p-5 shadow-card">
    <h2 className="text-gray-900">{label}</h2>
    <p className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-[32px] leading-10 font-semibold tracking-[-0.04em]">{value ?? "—"}</span>
      {value === null && <span className="text-[13px] font-medium text-gray-900">{missing}</span>}
      {value !== null && aside && (
        <span className={`text-[13px] font-medium ${tones[aside.tone ?? "plain"]}`}>{aside.text}</span>
      )}
    </p>
    <p className="text-[13px] leading-4.5 text-pretty text-gray-900">{children}</p>
  </section>
);

type StatRowProps = {
  /** The same tiles before their numbers are there, for a row that loads. */
  placeholder?: ReactNode;
  children: ReactNode;
};

/** Four in a row on a wide screen, fewer when there is no room. */
export const StatRow = ({ placeholder, children }: StatRowProps) => {
  const row = "grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-4";
  if (!placeholder) return <div className={row}>{children}</div>;

  // Rows of one height, so that on a phone no tile moves when the one above it needs a line less.
  return (
    <Steady placeholder={<div className={`${row} auto-rows-fr`}>{placeholder}</div>}>
      <div className={`${row} flex-1 auto-rows-fr`}>{children}</div>
    </Steady>
  );
};
