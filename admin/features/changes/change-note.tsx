import type { RefObject } from "react";
import { Note } from "@/components/ui/note";

type ChangeNoteProps = { note: string | null; place: RefObject<HTMLDivElement | null> };

/** Keeps saying that a change was made, where the page has no other sign of it. Has the focus after it. */
export const ChangeNote = ({ note, place }: ChangeNoteProps) =>
  note && (
    <div ref={place} tabIndex={-1} className="outline-none">
      <Note tone="green">{note}</Note>
    </div>
  );
