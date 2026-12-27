import { createContext, use } from "react";

type SheetRoom = {
  /** Points of the sheet's body that are out of view. Below 0 when a sheet that keeps its height has room to spare. */
  overflow: number;
  /** The sheet keeps its height from now until it closes, whatever its content does. */
  keepHeight: () => void;
};

export const SheetRoomContext = createContext<SheetRoom>({ overflow: 0, keepHeight: () => undefined });

/**
 * For content that is tapped again and again, such as a calendar. A sheet stands on the bottom of the
 * screen, so everything in it moves when its height changes, and the next tap lands on something else.
 */
export const useSheetRoom = () => use(SheetRoomContext);
