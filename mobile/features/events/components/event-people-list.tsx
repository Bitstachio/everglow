import { Avatar } from "@/components/ui/avatar";
import { EdgePrint } from "@/components/ui/edge-print";
import { PersonRow } from "@/components/ui/person-row";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import type { AccessLevel, EventParticipantResponseDto } from "../types";

type EventPeopleListProps = {
  participants: EventParticipantResponseDto[];
  currentUserId?: string;
  /** Opens someone else's actions: report, block, and for organizers remove (11.2, 11.8). */
  onPerson: (participant: EventParticipantResponseDto) => void;
};

export const ROLE_KEY = {
  ORGANIZER: "common:roles.organizer",
  PARTICIPANT: "common:roles.participant",
  VIEWER: "common:roles.viewer",
} as const satisfies Record<AccessLevel, string>;

/** People list for a sheet: organizers first, then everyone else as they appear. */
export const EventPeopleList = ({ participants, currentUserId, onPerson }: EventPeopleListProps) => {
  const { t } = useTranslation(["event", "common"]);
  const ordered = [
    ...participants.filter((participant) => participant.accessLevel === "ORGANIZER"),
    ...participants.filter((participant) => participant.accessLevel !== "ORGANIZER"),
  ];

  return (
    <View testID="event-people" className="gap-4">
      <EdgePrint accessibilityRole="header">{t("people.edge", { count: participants.length })}</EdgePrint>
      <ScrollView className="max-h-96">
        {ordered.map((participant) => {
          const isYou = participant.userId === currentUserId;
          const name = participant.name || t("people.unknown");
          return (
            <PersonRow
              key={participant.userId}
              avatar={<Avatar userId={participant.userId} name={participant.name} uri={participant.avatarUrl} />}
              name={name}
              youMark={isYou ? t("people.youMark") : undefined}
              roleLabel={t(ROLE_KEY[participant.accessLevel])}
              disabled={isYou}
              onPress={isYou ? undefined : () => onPerson(participant)}
            />
          );
        })}
      </ScrollView>
    </View>
  );
};
