import { Avatar } from "@/components/ui/avatar";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { View } from "react-native";
import type { EventParticipantResponseDto } from "../types";

/** Places in the row: a face each, or the last one for how many more there are. */
const PLACES = 4;

/**
 * Whose faces to show, and how many more there are. Everyone while they fit,
 * so it never says "+1" where that person's face would go. The host is first,
 * then people with a picture.
 */
export const pickFaces = (people: EventParticipantResponseDto[], count: number) => {
  const shown = count > PLACES ? PLACES - 1 : count;
  const rank = (person: EventParticipantResponseDto) =>
    person.accessLevel === "ORGANIZER" ? 0 : person.avatarUrl ? 1 : 2;
  const faces = [...people].sort((a, b) => rank(a) - rank(b)).slice(0, shown);
  return { faces, empty: shown - faces.length, more: count - shown };
};

type EventFacesProps = {
  /** Empty while they load: the places are there already, so nothing moves when the faces come. */
  people: EventParticipantResponseDto[];
  /** Everyone in the event. */
  count: number;
  /** What they lie on: the band under an event's name, or the page itself. */
  on?: "band" | "ground";
};

// Each place covers the edge of the one before, with a ring of the colour under them in between.
const PLACE = {
  band: "-ml-2.5 rounded-full border-2 border-rebate",
  ground: "-ml-2.5 rounded-full border-2 border-ground",
};

/** The people in an event as overlapping faces. Its button carries the words for a screen reader. */
export const EventFaces = ({ people, count, on = "band" }: EventFacesProps) => {
  const { faces, empty, more } = pickFaces(people, count);
  return (
    <View className="flex-row items-center pl-2.5">
      {faces.map((person) => (
        <View key={person.userId} testID="event-face" className={PLACE[on]}>
          <Avatar userId={person.userId} name={person.name} uri={person.avatarUrl} size="face" />
        </View>
      ))}
      {Array.from({ length: empty }, (_, place) => (
        <View key={place} testID="event-face-empty" className={PLACE[on]}>
          <View className="size-7 rounded-full bg-border" />
        </View>
      ))}
      {more > 0 ? (
        <View className={PLACE[on]}>
          <View className="h-7 min-w-7 items-center justify-center rounded-full bg-border px-1.5">
            <EdgePrint allowFontScaling={false}>
              <EdgeValue>{`+${more}`}</EdgeValue>
            </EdgePrint>
          </View>
        </View>
      ) : null}
    </View>
  );
};
