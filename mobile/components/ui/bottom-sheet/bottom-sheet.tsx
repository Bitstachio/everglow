import { AppIcon } from "@/components/ui/app-icon";
import { H2 } from "@/components/ui/heading";
import { IconButton } from "@/components/ui/icon-button";
import i18n from "@/i18n/instance";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft, X } from "phosphor-react-native";
import { type ReactNode } from "react";
import { View } from "react-native";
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
   * While an action from this sheet is running, scrim, grabber, swipe, the
   * close button, and system back do nothing.
   */
  dismissible?: boolean;
};

type TaskSheetProps = SharedSheetProps & {
  kind: "task";
  title: string;
  closeAccessibilityLabel?: string;
  /**
   * One level up inside this sheet. System back uses this when set; the scrim,
   * grabber, swipe, and close button still call `onClose`.
   */
  onBack?: () => void;
  backAccessibilityLabel?: string;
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
  onClose: () => void;
  onBack?: () => void;
  closeAccessibilityLabel?: string;
  backAccessibilityLabel?: string;
  dismissible: boolean;
};

const TaskHeader = ({
  title,
  onClose,
  onBack,
  closeAccessibilityLabel,
  backAccessibilityLabel,
  dismissible,
}: TaskHeaderProps) => {
  const closeLabel = closeAccessibilityLabel ?? i18n.t("actions.close", { ns: "common" });
  const backLabel = backAccessibilityLabel ?? i18n.t("actions.back", { ns: "common" });

  return (
    <View className="flex-row items-center gap-3">
      {onBack ? (
        <IconButton accessibilityLabel={backLabel} disabled={!dismissible} onPress={onBack}>
          <CaretLeft size={18} weight="bold" color={colorTokens.text} />
        </IconButton>
      ) : null}
      <H2 className="min-w-0 flex-1">{title}</H2>
      <IconButton accessibilityLabel={closeLabel} disabled={!dismissible} onPress={onClose}>
        <AppIcon icon={X} size="sm" color={colorTokens.text} />
      </IconButton>
    </View>
  );
};

export const BottomSheet = (props: BottomSheetProps) => {
  const { visible, onClose, onClosed, children, testID, dismissAccessibilityLabel, kind } = props;
  const dismissible = props.dismissible !== false;
  const onBack = kind === "task" ? props.onBack : undefined;
  const accessibilityLabel = kind === "task" ? props.title : props.accessibilityLabel;
  const header =
    kind === "task" ? (
      <TaskHeader
        title={props.title}
        onClose={onClose}
        onBack={onBack}
        closeAccessibilityLabel={props.closeAccessibilityLabel}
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
      header={header}
    >
      {children}
    </BottomSheetShell>
  );
};
