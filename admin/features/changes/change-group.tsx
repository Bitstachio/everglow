import type { ReactNode, RefObject } from "react";

type ChangeGroupProps = {
  label: string;
  place: RefObject<HTMLDivElement | null>;
  className: string;
  children: ReactNode;
};

/** The state of something and the buttons that change it. Has the focus after a change: its button can be gone then. */
export const ChangeGroup = ({ label, place, className, children }: ChangeGroupProps) => (
  <div ref={place} role="group" aria-label={label} tabIndex={-1} className={`outline-none ${className}`}>
    {children}
  </div>
);
