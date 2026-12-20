import { IconButton } from "@/components/ui/icon-button";
import i18n from "@/i18n/instance";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft } from "phosphor-react-native";
import { useState, type ReactNode } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetShell } from "./bottom-sheet-shell";

type SharedSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has fully gone, for something that must not open over it. */
  onClosed?: () => void;
  children: ReactNode;
  testID?: string;
  dismissAccessibilityLabel?: string;
  /**
   * While an action from this sheet is running, scrim, grabber, swipe, and
   * system back do nothing.
   */
  dismissible?: boolean;
};

type TaskSheetProps = SharedSheetProps & {
  kind: "task";
  title: string;
  /**
   * One level up inside this sheet. System back uses this when set; the scrim,
   * grabber, and swipe still call `onClose`.
   */
  onBack?: () => void;
  backAccessibilityLabel?: string;
  /**
   * The body has a long list in a `ScrollView` of its own. That list gets
   * shorter (give it `shrink`) so that the handle, the title and the actions
   * stay in view on every screen.
   */
  hasList?: boolean;
};

type ConfirmSheetProps = SharedSheetProps & {
  kind: "confirm";
  /** Accessible name. The question itself is content, not sheet chrome. */
  accessibilityLabel: string;
};

type ActionSheetProps = SharedSheetProps & {
  kind: "action";
  /** Accessible name. Shown only to assistive tech, unless the content has its own context header. */
  accessibilityLabel: string;
};

export type BottomSheetProps = TaskSheetProps | ConfirmSheetProps | ActionSheetProps;

type TaskHeaderProps = {
  title: string;
  onBack?: () => void;
  backAccessibilityLabel?: string;
  dismissible: boolean;
};

const TaskHeader = ({ title, onBack, backAccessibilityLabel, dismissible }: TaskHeaderProps) => (
  <View className="flex-row items-center gap-3">
    {onBack ? (
      <IconButton
        accessibilityLabel={backAccessibilityLabel ?? i18n.t("actions.back", { ns: "common" })}
        disabled={!dismissible}
        onPress={onBack}
      >
        <CaretLeft size={18} weight="bold" color={colorTokens.text} />
      </IconButton>
    ) : null}
    <Text accessibilityRole="header" className="min-w-0 flex-1 font-display text-xl text-text">
      {title}
    </Text>
  </View>
);

/** The share of the screen a sheet may take (docs/bottom-sheets.md). */
const MAX_SHARE = 0.9;
/** What a task sheet draws around its title and body: the handle, the gaps and the space under the actions. */
const CHROME_HEIGHT = 84;

/** The body of a task sheet with a list: never so tall that the sheet outgrows the screen. */
const ListBody = ({ headerHeight, children }: { headerHeight: number; children: ReactNode }) => {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="sheet-list-body"
      className="gap-6"
      style={{ maxHeight: Math.floor(height * MAX_SHARE) - CHROME_HEIGHT - headerHeight - insets.bottom }}
    >
      {children}
    </View>
  );
};

export const BottomSheet = (props: BottomSheetProps) => {
  const { visible, onClose, onClosed, children, testID, dismissAccessibilityLabel, kind } = props;
  const dismissible = props.dismissible !== false;
  const onBack = kind === "task" ? props.onBack : undefined;
  const hasList = kind === "task" && props.hasList === true;
  // One line of the title until it is measured: large text can need two.
  const [headerHeight, setHeaderHeight] = useState(28);
  const accessibilityLabel = kind === "task" ? props.title : props.accessibilityLabel;
  const header =
    kind === "task" ? (
      <View onLayout={({ nativeEvent }) => setHeaderHeight(nativeEvent.layout.height)}>
        <TaskHeader
          title={props.title}
          onBack={onBack}
          backAccessibilityLabel={props.backAccessibilityLabel}
          dismissible={dismissible}
        />
      </View>
    ) : null;

  return (
    <BottomSheetShell
      visible={visible}
      onClose={onClose}
      onClosed={onClosed}
      // Back closes a sheet with a list, as without it. To the shell `onBack` also means
      // that the body scrolls by itself, so a finger on the list never drags the sheet.
      onBack={onBack ?? (hasList ? onClose : undefined)}
      testID={testID}
      dismissAccessibilityLabel={dismissAccessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      dismissible={dismissible}
      header={header}
    >
      {hasList ? <ListBody headerHeight={headerHeight}>{children}</ListBody> : children}
    </BottomSheetShell>
  );
};
