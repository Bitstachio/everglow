import type { ReactNode } from "react";

const tones = {
  gray: "bg-gray-200 text-gray-1000",
  red: "bg-red-200 text-red-900",
  amber: "bg-amber-200 text-amber-900",
  blue: "bg-blue-200 text-blue-900",
  green: "bg-green-200 text-green-900",
};

export type BadgeTone = keyof typeof tones;

/** A short label. The color only backs up what the words say. */
export const Badge = ({ tone = "gray", children }: { tone?: BadgeTone; children: ReactNode }) => (
  <span
    className={`inline-flex h-6 flex-none items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap ${tones[tone]}`}
  >
    {children}
  </span>
);
