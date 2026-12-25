import type { ReactNode } from "react";

/** Says once that something is loading. The gray shapes inside are hidden from screen readers. */
export const Loading = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="status">
    <span className="sr-only">{label}</span>
    <div aria-hidden="true">{children}</div>
  </div>
);

/** A gray shape in the place of text that is on its way. Give it the width of that text. */
export const Skeleton = ({ className = "w-full" }: { className?: string }) => (
  <span className={`block h-4 rounded-control bg-gray-200 motion-safe:animate-pulse ${className}`} />
);
