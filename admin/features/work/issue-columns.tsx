import type { ReactNode } from "react";

/** The text of an issue beside its details. Under each other where there is no room for both. */
export const IssueColumns = ({ main, side }: { main: ReactNode; side: ReactNode }) => (
  <div className="flex flex-wrap items-start gap-6">
    <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">{main}</div>
    <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-6">{side}</div>
  </div>
);
