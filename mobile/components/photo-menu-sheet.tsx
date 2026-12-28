import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { MenuAction } from "@/components/ui/menu-action";
import type { PhotoMenuSheetProps } from "@/hooks/use-pick-photo";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

/** Take, choose or remove a photo, and the question before a saved one goes. The state is `usePickPhoto`'s `menu`. */
export const PhotoMenuSheet = ({
  visible,
  title,
  options,
  asking,
  onChoose,
  onClose,
  onClosed,
}: PhotoMenuSheetProps) => {
  const { t } = useTranslation("common");
  const sheet = { testID: "photo-menu", visible, onClose, onClosed };

  if (asking) {
    return (
      <BottomSheet key="photo-menu" {...sheet} kind="confirm" accessibilityLabel={asking.question.title}>
        <DialogCard
          title={asking.question.title}
          body={asking.question.body}
          actions={
            <>
              <Button title={asking.label} variant="danger" onPress={() => onChoose(asking)} />
              <Button title={t("actions.cancel")} variant="secondary" onPress={onClose} />
            </>
          }
        />
      </BottomSheet>
    );
  }

  return (
    <BottomSheet key="photo-menu" {...sheet} kind="action" accessibilityLabel={title}>
      <View>
        {options.map((option, index) => (
          <MenuAction
            key={option.label}
            first={index === 0}
            label={option.label}
            icon={option.icon}
            danger={option.danger}
            onPress={() => onChoose(option)}
          />
        ))}
      </View>
    </BottomSheet>
  );
};
