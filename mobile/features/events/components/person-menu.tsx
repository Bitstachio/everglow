import { Avatar } from "@/components/ui/avatar";
import { EdgePrint } from "@/components/ui/edge-print";
import { MenuAction } from "@/components/ui/menu-action";
import { Monochrome } from "@/components/ui/monochrome";
import { Flag, Prohibit, UserMinus, Users } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import type { EventParticipantResponseDto } from "../types";

type PersonMenuProps = {
  person: EventParticipantResponseDto;
  /** Their role in edge print: "Participant". */
  roleLabel: string;
  /** Off once the event's photos are gone or hidden: the API then counts 0 for everyone. */
  showsPhotoCount: boolean;
  onReport: () => void;
  onBlock: () => void;
  onUnblock: () => void;
  /** Organizers only: open the role picker for someone else. */
  onChangeRole?: () => void;
  /** Organizers only, for someone who isn't an organizer. */
  onRemove?: () => void;
};

/** Actions for someone on the people list: report, block or unblock, and for organizers remove. */
export const PersonMenu = ({
  person,
  roleLabel,
  showsPhotoCount,
  onReport,
  onBlock,
  onUnblock,
  onChangeRole,
  onRemove,
}: PersonMenuProps) => {
  const { t } = useTranslation(["report", "event"]);
  const name = person.name || t("event:people.unknown");
  const meta = showsPhotoCount
    ? t("person.edge", { role: roleLabel, frames: t("person.photos", { count: person.photoCount }) })
    : roleLabel;
  return (
    <View testID="person-menu">
      <View className="flex-row items-center gap-3 pb-4">
        <Monochrome className="size-[52px] overflow-hidden rounded-frame">
          <Avatar userId={person.userId} name={person.name} uri={person.avatarUrl} size="fill" />
        </Monochrome>
        <View className="min-w-0 flex-1 gap-1">
          <Text accessibilityRole="header" className="font-display text-title-sheet text-text" numberOfLines={1}>
            {name}
          </Text>
          <View className="min-w-0 flex-row flex-wrap items-baseline gap-x-1.5">
            {person.username ? (
              <Text className="shrink font-sans text-body text-text-2" numberOfLines={1}>
                {t("person.username", { username: person.username })}
              </Text>
            ) : null}
            {person.username ? <EdgePrint size="frame-label">·</EdgePrint> : null}
            <EdgePrint size="frame-label" numberOfLines={1} className="shrink">
              {meta}
            </EdgePrint>
          </View>
        </View>
      </View>
      {/* Name lives in the header; keep the rows short. */}
      {onChangeRole ? <MenuAction label={t("event:role.change")} icon={Users} onPress={onChangeRole} /> : null}
      <MenuAction label={t("menu.reportPerson")} icon={Flag} onPress={onReport} />
      {person.isBlockedByCaller ? (
        <MenuAction label={t("menu.unblockPerson")} icon={Prohibit} onPress={onUnblock} />
      ) : (
        <MenuAction muted label={t("menu.blockPerson")} icon={Prohibit} onPress={onBlock} />
      )}
      {onRemove ? <MenuAction label={t("menu.remove")} icon={UserMinus} onPress={onRemove} /> : null}
    </View>
  );
};
