import { createContext, use } from "react";

type SheetRoom = {
  /** How tall the sheet's body is, in points: what the keyboard, the title and the footer leave. No limit outside a sheet. */
  height: number;
  /** Points of the sheet's body that are out of view. Below 0 when a sheet that keeps its height has room to spare. */
  overflow: number;
  /** The sheet keeps its height from now until it closes, whatever its content does. */
  keepHeight: () => void;
  /** The sheet stands still, open. Always outside a sheet. */
  atRest: boolean;
};

export const SheetRoomContext = createContext<SheetRoom>({
  height: Infinity,
  overflow: 0,
  keepHeight: () => undefined,
  atRest: true,
});

/**
 * For content that is tapped again and again, such as a calendar. A sheet stands on the bottom of the
 * screen, so everything in it moves when its height changes, and the next tap lands on something else.
 */
export const useSheetRoom = () => use(SheetRoomContext);
