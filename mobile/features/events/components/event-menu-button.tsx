import { AppIcon } from "@/components/ui/app-icon";
import { IconButton } from "@/components/ui/icon-button";
import { colorTokens } from "@/theme/tokens";
import { DotsThree } from "phosphor-react-native";
import { useTranslation } from "react-i18next";

type EventMenuButtonProps = {
  /** Reports that wait for this organizer; 0 for everyone else. */
  toCheck: number;
  onPress: () => void;
};

/** The event page's ⋯, open or closed. A dot says a report waits inside, and a screen reader hears how many. */
export const EventMenuButton = ({ toCheck, onPress }: EventMenuButtonProps) => {
  const { t } = useTranslation("event");
  return (
    <IconButton
      testID="event-menu-button"
      accessibilityLabel={toCheck > 0 ? t("menuToCheck", { count: toCheck }) : t("menu")}
      dot={toCheck > 0}
      onPress={onPress}
    >
      <AppIcon icon={DotsThree} size="sm" color={colorTokens.text} />
    </IconButton>
  );
};
