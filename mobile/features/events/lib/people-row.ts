import type { EventParticipantResponseDto } from "@/lib/api/generated/types.gen";

type Participant = Pick<EventParticipantResponseDto, "userId" | "name" | "username" | "avatarUrl">;

export type PeopleRow = {
  /** Faces for the pile: everyone else first, then you. */
  faces: Participant[];
  /** Up to two first names of the others, in list order. */
  named: string[];
  /** Others on the roll beyond the named ones. */
  rest: number;
};

const NAMED = 2;
const FACES = 5;

const firstName = (person: Participant): string => {
  const full = person.name?.trim() || person.username;
  return full.split(/\s+/)[0];
};

/** Who the band's People row shows: a few faces and "Sam, Jo and 10 others". You are never named. */
export const peopleRow = (participants: Participant[], viewerId: string | undefined): PeopleRow => {
  const others = participants.filter((person) => person.userId !== viewerId);
  const you = participants.filter((person) => person.userId === viewerId);
  const named = others.slice(0, NAMED).map(firstName);
  return { faces: [...others, ...you].slice(0, FACES), named, rest: others.length - named.length };
};
