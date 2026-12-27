import { EdgePrint } from "@/components/ui/edge-print";
import { PersonActionRow } from "@/components/ui/person-action-row";
import { Text, View } from "react-native";

type BlockedPersonRowProps = {
  /** Position in the list, 1-based. */
  number: number;
  /** Their name, or a stand-in when the account has no profile. */
  name: string;
  /** "@handle", when they have one. */
  handle?: string;
  /** In place of a photo, which the list of blocks doesn't have. Empty for an account with no profile. */
  initials: string;
  unblockLabel: string;
  unblockA11y: string;
  onUnblock: () => void;
};

/** 14.8 One blocked person: number, initials, name and handle, Unblock. */
export const BlockedPersonRow = ({
  number,
  name,
  handle,
  initials,
  unblockLabel,
  unblockA11y,
  onUnblock,
}: BlockedPersonRowProps) => (
  <PersonActionRow
    number={number}
    avatar={
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="size-9 items-center justify-center rounded-frame bg-frame-empty"
      >
        <Text allowFontScaling={false} className="font-mono-semibold text-edge-print text-edge">
          {initials}
        </Text>
      </View>
    }
    name={name}
    detail={handle ? <EdgePrint numberOfLines={1}>{handle}</EdgePrint> : null}
    actionLabel={unblockLabel}
    actionA11y={unblockA11y}
    onAction={onUnblock}
  />
);
