import { IconButton } from "@/components/ui/icon-button";
import i18n from "@/i18n/instance";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft } from "phosphor-react-native";
import { type ReactNode } from "react";
import { Text, View } from "react-native";
import { BottomSheetShell } from "./bottom-sheet-shell";

type SharedSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has fully gone, for something that must not open over it. */
  onClosed?: () => void;
  children: ReactNode;
  /** The buttons of a sheet that can get taller than the screen. They stay in view while `children` scrolls. */
  footer?: ReactNode;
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
};

type ConfirmSheetProps = SharedSheetProps & {
  kind: "confirm";
  /** Accessible name. The question itself is content, not sheet chrome. */
  accessibilityLabel: string;
  /** For an action that can't be undone: taps in the sheet count only once it stands still. */
  waitsToSettle?: boolean;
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

export const BottomSheet = (props: BottomSheetProps) => {
  const { visible, onClose, onClosed, children, footer, testID, dismissAccessibilityLabel, kind } = props;
  const dismissible = props.dismissible !== false;
  const onBack = kind === "task" ? props.onBack : undefined;
  const accessibilityLabel = kind === "task" ? props.title : props.accessibilityLabel;
  const header =
    kind === "task" ? (
      <TaskHeader
        title={props.title}
        onBack={onBack}
        backAccessibilityLabel={props.backAccessibilityLabel}
        dismissible={dismissible}
      />
    ) : null;

  return (
    <BottomSheetShell
      visible={visible}
      onClose={onClose}
      onClosed={onClosed}
      onBack={onBack}
      testID={testID}
      dismissAccessibilityLabel={dismissAccessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      dismissible={dismissible}
      waitsToSettle={kind === "confirm" && props.waitsToSettle}
      header={header}
      footer={footer}
    >
      {children}
    </BottomSheetShell>
  );
};
