"use client";

import { Note } from "@/components/ui/note";
import { useHasDraft } from "@/lib/use-draft";

/**
 * Under a page that took the place of a form. Whether the last try was saved isn't known then: the connection can end
 * right after the change.
 */
export const DraftKept = () =>
  useHasDraft() && (
    <Note title="Your Text Is Kept">
      What you were writing is still in this tab and comes back with the page. Check that it wasn’t saved before you
      send it again.
    </Note>
  );
