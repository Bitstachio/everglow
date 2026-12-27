import "./chart-colors.css";

/** Blue, teal, orange: give them out in this order. The other three are for steps of one thing, from early to late. */
export type ChartColor = "blue" | "teal" | "orange" | "early" | "middle" | "late";

export const chartColor = (color: ChartColor) => `var(--chart-${color})`;
