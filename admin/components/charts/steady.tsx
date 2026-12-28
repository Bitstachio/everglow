import type { ReactNode } from "react";

type SteadyProps = {
  /** What stands here while the numbers are on their way. Make it as tall as the longest answer. */
  placeholder: ReactNode;
  children: ReactNode;
};

/**
 * Keeps at least the height of its placeholder, so what is below stays where it is when the numbers come, and also when
 * there are none yet. The placeholder stays under the content, unseen, because only the browser knows how its text wraps
 * on this screen.
 */
export const Steady = ({ placeholder, children }: SteadyProps) => (
  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
    <div
      aria-hidden="true"
      data-placeholder
      className="invisible col-start-1 row-start-1 flex min-w-0 flex-col **:animate-none!"
    >
      {placeholder}
    </div>
    <div className="col-start-1 row-start-1 flex min-w-0 flex-col">{children}</div>
  </div>
);
