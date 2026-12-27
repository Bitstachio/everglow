import type { ReactNode } from "react";

/** What something is filed under. Quieter than a Badge, which says how it is doing. */
export const Tag = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex min-h-5.5 items-center rounded-control border border-gray-400 px-1.75 text-xs text-gray-900">
    {children}
  </span>
);
