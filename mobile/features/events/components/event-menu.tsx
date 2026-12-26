import { MenuAction } from "@/components/ui/menu-action";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Flag, Scissors, SignOut, SlidersHorizontal, Trash, Users } from "phosphor-react-native";
import type { MemberRole } from "../lib/event-page";

type EventMenuProps = {
  role: MemberRole;
  /** Organizers manage settings except on a suspended roll. */
  canOpenSettings: boolean;
  /** Cut while the gallery is still open (or upcoming). */
  canCut: boolean;
  /** Delete once it has closed, in Cut's place. */
  canDelete?: boolean;
  /** Why it can't be deleted yet: the row says so, and opens the reports when they are what it waits for. */
  deleteWaits?: { reason: string; opensReports: boolean; needsYou: boolean } | null;
  /** Hidden for a last organizer alone (End or Delete instead), and on a closed event, whose page has the button. */
  canLeave?: boolean;
  /** Reports to check, for an organizer who can review them; left out hides the row. */
  reports?: { toCheck: number; onOpen: () => void };
  /** The band under the title opens People, so an organizer's menu leaves it out. A closed roll has no band. */
  peopleOnScreen?: boolean;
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
  deleteWaits = null,
  canLeave = true,
  reports,
  peopleOnScreen = true,
  onOpenPeopleList,
  onOpenSettings,
  onCut,
  onDelete,
  onReportEvent,
  onLeave,
}: EventMenuProps) => {
  const { t } = useTranslation(["event", "report"]);

  if (role === "organizer") {
    // The footer invites and the band opens People, so the menu holds only what isn't on screen.
    const rows: (ComponentProps<typeof MenuAction> | false)[] = [
      !peopleOnScreen && { label: t("menuSheet.people"), icon: Users, onPress: onOpenPeopleList },
      reports != null && {
        label: t("report:menu.reports"),
        toDo: reports.toCheck ? t("report:menu.toCheck", { count: reports.toCheck }) : undefined,
        icon: Flag,
        onPress: reports.onOpen,
      },
      canOpenSettings && { label: t("menuSheet.settings"), icon: SlidersHorizontal, onPress: onOpenSettings },
      canCut && { testID: "event-menu-end-early", label: t("menuSheet.cut"), icon: Scissors, onPress: onCut },
      canDelete &&
        onDelete != null && {
          testID: "event-menu-delete",
          label: t("menuSheet.delete"),
          icon: Trash,
          danger: true,
          reason: deleteWaits?.reason,
          reasonNeedsYou: deleteWaits?.needsYou,
          disabled: deleteWaits !== null && !deleteWaits.opensReports,
          onPress: deleteWaits?.opensReports && reports ? reports.onOpen : onDelete,
        },
      canLeave && { label: t("menuSheet.leave"), icon: SignOut, onPress: onLeave },
    ];
    return (
      <View testID="event-menu">
        {rows
          .filter((row) => row !== false)
          .map((row, index) => (
            <MenuAction key={row.label} {...row} first={index === 0} />
          ))}
      </View>
    );
  }

  return (
    <View testID="event-menu">
      <MenuAction first label={t("menuSheet.people")} icon={Users} onPress={onOpenPeopleList} />
      <MenuAction label={t("report:menu.reportEvent")} icon={Flag} onPress={onReportEvent} />
      {canLeave ? <MenuAction label={t("menuSheet.leave")} icon={SignOut} onPress={onLeave} /> : null}
    </View>
  );
};
