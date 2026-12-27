import { colorTokens } from "@/theme/tokens";
import { RefreshControl as RNRefreshControl, type RefreshControlProps } from "react-native";

/** Pull-to-refresh spinner styled for Everglow's dark ground. */
export const RefreshControl = ({
  tintColor = colorTokens.text,
  colors = [colorTokens.text],
  progressBackgroundColor = colorTokens.sheet,
  ...props
}: RefreshControlProps) => (
  <RNRefreshControl
    tintColor={tintColor}
    colors={colors}
    progressBackgroundColor={progressBackgroundColor}
    {...props}
  />
);
