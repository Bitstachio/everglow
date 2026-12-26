import { createContext, use } from "react";

export const SheetOverflowContext = createContext(0);

/** How many points of the sheet's body are out of view, for content that can give up some empty space. 0 when all fits. */
export const useSheetOverflow = () => use(SheetOverflowContext);
