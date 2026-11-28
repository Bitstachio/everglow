import { type ComponentProps } from "react";
import { EdgePrint } from "./edge-print";

type FilterSheetLabelProps = Omit<ComponentProps<typeof EdgePrint>, "tone" | "size">;

/**
 * Section label inside Filter sheets (home Filter / Sort, gallery Filter photos).
 * One component so those menus stay on the same type.
 */
export const FilterSheetLabel = (props: FilterSheetLabelProps) => <EdgePrint {...props} />;
