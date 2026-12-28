import type { ReactNode } from "react";

const tones = {
  gray: "border-gray-400 bg-background-subtle text-gray-1000",
  red: "border-red-400 bg-red-100 text-red-900",
  amber: "border-amber-400 bg-amber-100 text-amber-900",
  green: "border-green-400 bg-green-100 text-green-900",
};

type NoteProps = {
  tone?: keyof typeof tones;
  /** What it comes down to, in bold at the start. */
  title?: ReactNode;
  children: ReactNode;
  /** A button or link at the end of the row. */
  action?: ReactNode;
  /** For a note that appears after something the person did: "alert" for a failure, "status" for the rest. */
  role?: "alert" | "status";
};

/** Something to know before going on. */
export const Note = ({ tone = "gray", title, children, action, role }: NoteProps) => (
  <div
    role={role}
    className={`flex flex-wrap items-center gap-3 rounded-control border px-3 py-2.5 wrap-break-word ${tones[tone]}`}
  >
    <div className="min-w-0 flex-[1_1_240px] text-pretty">
      {title && <strong className="font-semibold">{title}: </strong>}
      {children}
    </div>
    {action}
  </div>
);
