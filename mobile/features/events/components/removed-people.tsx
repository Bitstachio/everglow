import { Avatar } from "@/components/ui/avatar";
import { EdgePrint } from "@/components/ui/edge-print";
import { PersonActionRow } from "@/components/ui/person-action-row";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type RemovedPeopleProps = {
  people: {
    userId: string;
    name: string;
    /** "@handle", unless it stands in for the name. */
    handle?: string;
    /** They are being let back in. */
    busy: boolean;
    /** Why that failed. */
    error?: string;
  }[];
  onLetBackIn: (userId: string) => void;
};

/** The people removed from the event, under those in it, each with the way back. Nothing when there is nobody. */
export const RemovedPeople = ({ people, onLetBackIn }: RemovedPeopleProps) => {
  const { t } = useTranslation("event");
  if (people.length === 0) return null;
  return (
    <View testID="removed-people" className="mt-8">
      <EdgePrint accessibilityRole="header">{t("people.removed.title")}</EdgePrint>
      <Text className="mb-3 mt-1.5 font-sans text-body text-text-2">{t("people.removed.body")}</Text>
      <View className="border-t border-line">
        {people.map((person) => (
          <PersonActionRow
            key={person.userId}
            // The API lists them without their photo.
            avatar={<Avatar userId={person.userId} name={person.name} uri={null} />}
            name={person.name}
            detail={person.handle ? <EdgePrint uppercase={false}>{person.handle}</EdgePrint> : null}
            actionLabel={t("people.removed.letBackIn")}
            actionA11y={t("people.removed.letBackInA11y", { name: person.name })}
            onAction={() => onLetBackIn(person.userId)}
            busy={person.busy}
            error={person.error}
            wraps
          />
        ))}
      </View>
    </View>
  );
};
