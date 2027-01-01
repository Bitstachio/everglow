import type { Account } from "@/lib/api/accounts";
import { EMPTY_EVENT_GOES } from "@/features/events/empty-event";
import { confirmWord } from "@/lib/confirm-word";
import { formatCount } from "@/lib/format-count";

/** "Petra Lund (@petra.lund)", or what there is of it. */
export const describePerson = ({ name, username }: Pick<Account, "name" | "username">) => {
  if (!username) return name ?? "An account that hasn’t finished signing up";
  return name ? `${name} (@${username})` : `@${username}`;
};

/** "@petra.lund", to start a sentence about what was done. */
export const shortName = ({ name, username }: Pick<Account, "name" | "username">) =>
  username ? `@${username}` : (name ?? "The account");

/** How many running events they organize, or null when the page doesn't have all of their events. */
const organizedCount = ({ events: { items, nextCursor } }: Account) =>
  nextCursor === null
    ? items.filter(({ accessLevel, status }) => accessLevel === "ORGANIZER" && status !== "SUSPENDED").length
    : null;

const eventsOf = (account: Account): string[] => {
  const count = organizedCount(account);
  if (count === 0) return [];
  if (count === null) return ["Events that nobody else can run are suspended too, for everyone in them."];
  return count === 1
    ? ["They organize 1 event. If nobody else can run it, it is suspended too, for everyone in it."]
    : [
        `They organize ${formatCount(count)} events. Those that nobody else can run are suspended too, for everyone in them.`,
      ];
};

/** What the dialog says, a paragraph each. */
export const suspensionOf = (account: Account): string[] => [
  "They can only see or delete their own account from now on. The app tells them that they are suspended, but not why.",
  ...eventsOf(account),
  "Open reports about them as a member close as upheld, except those for child safety or of their profile picture as an intimate image. Reports on their photos stay open.",
  EMPTY_EVENT_GOES,
  "You can lift the suspension here. Events suspended with it are restored separately, one by one.",
];

const organizesNothing = ({ events: { items, nextCursor } }: Account) =>
  nextCursor === null && items.every(({ accessLevel }) => accessLevel !== "ORGANIZER");

/** What the dialog says about deleting the account, a paragraph each. */
export const deletionOf = (account: Account): string[] => [
  "They lose their account and profile for good, and can’t sign in to it any more.",
  ...(organizesNothing(account)
    ? []
    : [
        "An event that nobody else can run goes to its longest-standing member. One with nobody else in it is deleted with all its photos, unless a review or an open report keeps it.",
      ]),
];

/** What the dialog says about removing the profile picture. */
export const pictureRemovalOf = ({ username, reportsReceived }: Account) => ({
  warnings:
    reportsReceived.open > 0
      ? [
          {
            title: "Check Their Reports",
            text: "If this picture was reported for child safety or as an intimate image, decide that report instead. That also removes the same picture everywhere else.",
          },
        ]
      : [],
  consequences: [
    "The picture is deleted for everyone. The account stays as it is otherwise.",
    "A copy is kept as evidence only when the picture was reported. Open reports stay open.",
    "Nobody is notified. They can add a new picture.",
  ],
  finalWord: confirmWord(username, "Remove Picture"),
});

export const LIFTING = [
  "They can use Everglow again, and run the events they organize. Nobody is notified.",
  "Events that are suspended stay so until a moderator restores each one. Reports that closed with the suspension stay closed.",
  "You can suspend them again.",
];
