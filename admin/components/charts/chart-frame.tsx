"use client";

import { type PointerEvent, type ReactNode, useRef, useState } from "react";
import { chartColor } from "@/components/charts/chart-colors";
import { formatTick, formatValue, type ValueFormat } from "@/components/charts/format";
import { type Point, runsOf, type Series, sumOf, valueOf } from "@/components/charts/points";
import { heightOf, labelEvery, type Scale } from "@/components/charts/scale";
import { patterns, stateNotes } from "@/components/charts/state-key";

/** How many labels fit under a chart in half the page, and under one as wide as the page. */
const FEW_LABELS = 5;
const MANY_LABELS = 14;

type ChartFrameProps = {
  /** What the chart shows, for a screen reader. */
  label: string;
  points: Point[];
  series: Series[];
  scale: Scale;
  format: ValueFormat;
  /** A line at the spot being read, or a light band behind the whole column. */
  cursor: "line" | "band";
  /** Whether the numbers of one spot add up to something, as the parts of a column do. */
  hasTotal?: boolean;
  /** The columns or lines. */
  children: ReactNode;
};

/** The axes, the grid, the gaps and the tooltip that every chart with a time axis shares. As tall as there is room for. */
export const ChartFrame = ({
  label,
  points,
  series,
  scale,
  format,
  cursor,
  hasTotal = false,
  children,
}: ChartFrameProps) => {
  const slider = useRef<HTMLInputElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [position, setPosition] = useState(points.length - 1);

  // A shorter range can arrive while a spot of the longer one is still remembered.
  const last = points.length - 1;
  const kept = Math.min(position, last);
  const active = hovered === null ? (focused ? kept : null) : Math.min(hovered, last);
  const slot = 100 / points.length;

  const spotAt = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const spot = Math.floor(((event.clientX - left) / width) * points.length);
    return Math.min(Math.max(spot, 0), points.length - 1);
  };

  return (
    <div className="@container flex flex-1 gap-2.5">
      <div aria-hidden="true" className="relative mb-7 w-10 flex-none">
        {scale.ticks.map((tick) => (
          <span
            key={tick}
            className="absolute right-0 translate-y-1/2 text-xs whitespace-nowrap text-gray-900 tabular-nums"
            style={{ bottom: `${heightOf(tick, scale)}%` }}
          >
            {formatTick(tick, Math.max(scale.high, -scale.low), format)}
          </span>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* The slider below does the same for a keyboard, so the pointer handlers here need no role. */}
        <div
          className="relative min-h-24 flex-1 touch-pan-y rounded-control outline-offset-6 outline-focus has-[:focus-visible]:outline-2"
          onPointerMove={(event) => setHovered(spotAt(event))}
          onPointerLeave={() => setHovered(null)}
          onPointerUp={(event) => {
            // A tap on a phone: keep reading that spot after the finger is gone, until a tap somewhere else.
            setPosition(spotAt(event));
            slider.current?.focus({ preventScroll: true });
          }}
        >
          <div aria-hidden="true">
            {active !== null && cursor === "band" && (
              <div
                className="absolute inset-y-0 bg-gray-100"
                style={{ left: `${active * slot}%`, width: `${slot}%` }}
              />
            )}
            {(["before", "missing"] as const).flatMap((state) =>
              runsOf(points, state).map(({ start, length }) => (
                <div
                  key={`${state}-${start}`}
                  data-state={state}
                  className={`absolute inset-y-0 ${patterns[state]}`}
                  style={{ left: `${start * slot}%`, width: `${length * slot}%` }}
                />
              )),
            )}
            {scale.ticks.map((tick) => (
              <div
                key={tick}
                className={`absolute inset-x-0 border-t ${tick === 0 && scale.low < 0 ? "border-(--chart-zero-line)" : "border-gray-400"}`}
                style={{ bottom: `${heightOf(tick, scale)}%` }}
              />
            ))}
            {active !== null && cursor === "line" && (
              <div
                className="absolute inset-y-0 border-l border-(--chart-zero-line)"
                style={{ left: `${(active + 0.5) * slot}%` }}
              />
            )}
            {children}
            {(["late", "partial"] as const).flatMap((state) =>
              runsOf(points, state).map(({ start, length }) => (
                <div
                  key={`${state}-${start}`}
                  data-state={state}
                  className={`absolute -bottom-1 h-0.5 ${patterns[state]}`}
                  style={{ left: `calc(${start * slot}% + 1px)`, width: `calc(${length * slot}% - 2px)` }}
                />
              )),
            )}
          </div>
          <input
            ref={slider}
            type="range"
            className="sr-only"
            aria-label={`${label}, one step at a time`}
            aria-valuetext={readingOf(points[kept]!, { series, format, hasTotal })}
            min={0}
            max={points.length - 1}
            value={kept}
            onChange={(event) => {
              setHovered(null);
              setPosition(Number(event.target.value));
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
          {active !== null && (
            <Tooltip
              point={points[active]!}
              series={series}
              format={format}
              hasTotal={hasTotal}
              at={(active + 0.5) * slot}
            />
          )}
        </div>
        <AxisLabels points={points} />
      </div>
    </div>
  );
};

const AxisLabels = ({ points }: { points: Point[] }) => {
  const few = labelEvery(points.length, FEW_LABELS);
  const many = labelEvery(points.length, MANY_LABELS);

  return (
    <div aria-hidden="true" className="relative mt-2 h-5 text-xs text-gray-900">
      {points.map((point, index) => {
        const inNarrow = index % few === 0;
        const inWide = index % many === 0;
        if (!inNarrow && !inWide) return null;
        // On a phone, next to a long last number, only every second one of the few fits.
        const inTiny = index % (few * 2) === 0;
        const upToWide = !inNarrow ? "hidden" : inTiny ? "" : "hidden @2xs:block";
        const shown = `${upToWide} ${inWide === inNarrow ? "" : inWide ? "@2xl:block" : "@2xl:hidden"}`;
        return (
          <span
            key={point.name}
            className={`absolute -translate-x-1/2 whitespace-nowrap ${shown}`}
            style={{ left: `${((index + 0.5) / points.length) * 100}%` }}
          >
            {point.label}
          </span>
        );
      })}
    </div>
  );
};

type ReadingOptions = { series: Series[]; format: ValueFormat; hasTotal: boolean };

const textOf = (value: number | null, format: ValueFormat) =>
  value === null ? "No number" : formatValue(value, format);

/** The tooltip as one sentence, for a screen reader. */
const readingOf = (point: Point, { series, format, hasTotal }: ReadingOptions) => {
  const note = point.state && stateNotes[point.state];
  if (series.every((one) => valueOf(point, one) === null)) return `${point.name}: ${note ?? "No number"}`;

  const values = series.map((one) => `${one.name} ${textOf(valueOf(point, one), format)}`);
  if (hasTotal) values.push(`Total ${textOf(sumOf(point, series), format)}`);
  return `${point.name}: ${values.join(", ")}${note ? `. ${note}` : ""}`;
};

const Tooltip = ({
  point,
  series,
  format,
  hasTotal,
  at,
}: ReadingOptions & { point: Point; /** In percent. */ at: number }) => {
  const isEmpty = series.every((one) => valueOf(point, one) === null);
  const note = point.state && stateNotes[point.state];

  return (
    <div
      // The slider already says this to a screen reader.
      aria-hidden="true"
      className="pointer-events-none absolute top-0 z-10 flex w-max max-w-52 flex-col gap-1.5 rounded-control bg-background px-3 py-2 text-[13px] leading-4.5 shadow-card"
      // On the side with more room, so it never leaves the chart.
      style={at < 50 ? { left: `calc(${at}% + 12px)` } : { right: `calc(${100 - at}% + 12px)` }}
    >
      <span className="text-gray-900">{point.name}</span>
      {!isEmpty && (
        <span className="grid grid-cols-[auto_auto_1fr] items-center gap-x-2 gap-y-1">
          {series.map((one) => (
            <span key={one.key} className="contents">
              <span className="h-0.5 w-3 rounded-full keeps-color" style={{ background: chartColor(one.color) }} />
              <span className="font-semibold tabular-nums">{textOf(valueOf(point, one), format)}</span>
              <span className="text-gray-900">{one.name}</span>
            </span>
          ))}
          {hasTotal && (
            <span className="contents">
              <span />
              <span className="font-semibold tabular-nums">{textOf(sumOf(point, series), format)}</span>
              <span className="text-gray-900">Total</span>
            </span>
          )}
        </span>
      )}
      {(note || isEmpty) && <span className="text-pretty text-gray-900">{note ?? "No number"}</span>}
    </div>
  );
};
