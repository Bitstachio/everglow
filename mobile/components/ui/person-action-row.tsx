import { type ReactNode } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { Button } from "./button";
import { EdgePrint } from "./edge-print";

type PersonActionRowProps = {
  /** Position in the list, 1-based. Omit when the order isn't meaningful. */
  number?: number;
  /** The person's photo or initials. */
  avatar: ReactNode;
  name: string;
  /** Under the name, usually their "@handle" in edge print. */
  detail?: ReactNode;
  actionLabel: string;
  /** The action with their name, for screen readers: every row has the same label. */
  actionA11y: string;
  onAction: () => void;
  /** Their action is being sent. */
  busy?: boolean;
  /** Why their last try failed, under the row until the next one. */
  error?: string;
  /** Show a long name in full, and move the action under it when large text leaves no room beside it. */
  wraps?: boolean;
};

/** The least width, counted in normal-size text, that fits a name beside the action. */
const SIDE_BY_SIDE_MIN = 300;

/** One person in a list with one thing to do for each, such as Unblock: photo, name, the action. */
export const PersonActionRow = ({
  number,
  avatar,
  name,
  detail,
  actionLabel,
  actionA11y,
  onAction,
  busy = false,
  error,
  wraps = false,
}: PersonActionRowProps) => {
  const { width, fontScale } = useWindowDimensions();
  const stacked = wraps && width / fontScale < SIDE_BY_SIDE_MIN;
  const action = (
    <Button
      title={actionLabel}
      accessibilityLabel={actionA11y}
      variant="ghost"
      fullWidth={false}
      isLoading={busy}
      onPress={onAction}
    />
  );
  return (
    <View className="min-h-14 justify-center border-b border-line py-2.5">
      <View className="flex-row items-center gap-3">
        {number !== undefined ? <EdgePrint className="w-6">{String(number).padStart(2, "0")}</EdgePrint> : null}
        {avatar}
        <View className="min-w-0 flex-1">
          <Text numberOfLines={wraps ? undefined : 1} className="font-sans-medium text-name text-text">
            {name}
          </Text>
          {detail}
        </View>
        {/* Flush with the rule, as drawn: the ghost button's own padding would inset it. */}
        {stacked ? null : <View className={wraps ? "-mr-2" : "-mr-2 self-start"}>{action}</View>}
      </View>
      {/* Its words level with the name: past a photo of size-10 and the gap, less the button's own padding. */}
      {stacked ? <View className="pl-11">{action}</View> : null}
      {error ? (
        // Level with the name too.
        <Text accessibilityRole="alert" className="mt-1 pl-13 font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
    </View>
  );
};
