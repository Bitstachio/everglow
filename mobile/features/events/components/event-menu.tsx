import { MenuAction } from "@/components/ui/menu-action";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Flag, QrCode, Scissors, SignOut, SlidersHorizontal, Trash, Users } from "phosphor-react-native";
import type { MemberRole } from "../lib/event-page";

type EventMenuProps = {
  role: MemberRole;
  /** Organizers manage settings except on a suspended roll. */
  canOpenSettings: boolean;
  /** Cut while the gallery is still open (or upcoming). */
  canCut: boolean;
  /** Delete once it has closed, in Cut's place. */
  canDelete?: boolean;
  /** Last organizer alone: Leave is hidden (End or Delete instead). */
  canLeave?: boolean;
  /** Reports to check, for an organizer who can review them; left out hides the row. */
  reports?: { toCheck: number; onOpen: () => void };
  onSendInvite: () => void;
  onOpenPeopleList: () => void;
  onOpenSettings: () => void;
  onCut: () => void;
  onDelete?: () => void;
  onReportEvent: () => void;
  onLeave: () => void;
};

/** The roll’s ⋯ menu. Organizers run the roll from it; everyone else can report the roll or leave. */
export const EventMenu = ({
  role,
  canOpenSettings,
  canCut,
  canDelete = false,
  canLeave = true,
  reports,
  onSendInvite,
  onOpenPeopleList,
  onOpenSettings,
  onCut,
  onDelete,
  onReportEvent,
  onLeave,
}: EventMenuProps) => {
  const { t } = useTranslation(["event", "report"]);

  if (role === "organizer") {
    return (
      <View testID="event-menu">
        <MenuAction first label={t("menuSheet.sendInvite")} icon={QrCode} onPress={onSendInvite} />
        {reports ? (
          <MenuAction
            label={
              reports.toCheck ? t("report:menu.reportsToCheck", { count: reports.toCheck }) : t("report:menu.reports")
            }
            icon={Flag}
            onPress={reports.onOpen}
          />
        ) : null}
        <MenuAction label={t("menuSheet.people")} icon={Users} onPress={onOpenPeopleList} />
        {canOpenSettings ? (
          <MenuAction label={t("menuSheet.settings")} icon={SlidersHorizontal} onPress={onOpenSettings} />
        ) : null}
        {canCut ? (
          <MenuAction testID="event-menu-end-early" label={t("menuSheet.cut")} icon={Scissors} onPress={onCut} />
        ) : null}
        {canDelete && onDelete ? (
          <MenuAction testID="event-menu-delete" label={t("menuSheet.delete")} icon={Trash} onPress={onDelete} />
        ) : null}
        {canLeave ? <MenuAction muted label={t("menuSheet.leave")} icon={SignOut} onPress={onLeave} /> : null}
      </View>
    );
  }

  return (
    <View testID="event-menu">
      <MenuAction first label={t("menuSheet.people")} icon={Users} onPress={onOpenPeopleList} />
      <MenuAction label={t("report:menu.reportEvent")} icon={Flag} onPress={onReportEvent} />
      <MenuAction label={t("menuSheet.leave")} icon={SignOut} onPress={onLeave} />
    </View>
  );
};
