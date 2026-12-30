import type { BadgeTone } from "@/components/ui/badge";
import type { ReportListItem } from "@/lib/api/reports";

type Reason = ReportListItem["reason"];
type Escalation = ReportListItem["escalationReasons"][number];

export const reasonLabels: Record<Reason, string> = {
  CHILD_SAFETY: "Child Safety",
  NON_CONSENSUAL_INTIMATE_IMAGE: "Intimate Image",
  NUDITY_OR_SEXUAL: "Nudity or Sexual",
  HARASSMENT: "Harassment",
  VIOLENCE: "Violence",
  SPAM: "Spam",
  OTHER: "Other",
};

/** The two reasons organizers never see, with a legal procedure each. */
export const isModeratorsOnly = (reason: Reason) =>
  reason === "CHILD_SAFETY" || reason === "NON_CONSENSUAL_INTIMATE_IMAGE";

export const reasonTone = ({
  reason,
  status,
  escalationReasons,
}: Pick<ReportListItem, "reason" | "status" | "escalationReasons">): BadgeTone => {
  if (isModeratorsOnly(reason)) return "red";
  return status === "OPEN" && escalationReasons.includes("EVENT_UNDER_REVIEW") ? "amber" : "gray";
};

/** Who the report is about, as they were called when it was filed. "@sam", or what is left to say without a name. */
export const describeSubject = ({ reportedUserId, evidence }: Pick<ReportListItem, "reportedUserId" | "evidence">) => {
  if (evidence?.subjectUsername) return `@${evidence.subjectUsername}`;
  return reportedUserId === null ? "a deleted account" : "an account with no username";
};

export const targetNouns = { PHOTO: "Photo", MEMBER: "Member", EVENT: "Event" } as const;

/** "Photo by @sam". What a row and a page call the report. */
export const describeTarget = (report: Pick<ReportListItem, "targetType" | "reportedUserId" | "evidence">) => {
  if (report.targetType === "EVENT") return "The event itself";
  return report.targetType === "PHOTO" ? `Photo by ${describeSubject(report)}` : `Member ${describeSubject(report)}`;
};

/** "Photo by @sam in “Lake weekend”". What a dialog says it is about, so that nobody decides the wrong one. */
export const describeCase = (
  report: Pick<ReportListItem, "targetType" | "reportedUserId" | "evidence" | "eventTitle">,
) => (report.targetType === "EVENT" ? `“${report.eventTitle}”` : `${describeTarget(report)} in “${report.eventTitle}”`);

/** "the photo by @sam", for a sentence about what was done with it. */
export const nameTarget = (
  report: Pick<ReportListItem, "targetType" | "reportedUserId" | "evidence" | "eventTitle">,
) => {
  if (report.targetType === "EVENT") return `“${report.eventTitle}”`;
  return report.targetType === "PHOTO" ? `the photo by ${describeSubject(report)}` : describeSubject(report);
};

const hidden: Record<ReportListItem["targetType"], string> = {
  PHOTO: " The photo is hidden from everyone.",
  EVENT: " The cover is hidden from everyone.",
  MEMBER: "",
};

/** Only an intimate-image report is sure to be about their picture. */
const hiddenPicture = ({ targetType }: Pick<ReportListItem, "targetType">) =>
  targetType === "MEMBER" ? " Their profile picture is hidden from everyone but them." : "";

/** Why a report is with the moderators, the reason that says the most first. */
const escalations: [Escalation, (report: Pick<ReportListItem, "targetType">) => string][] = [
  [
    "INTIMATE_IMAGE",
    (report) => `Intimate image: only moderators handle these.${hidden[report.targetType]}${hiddenPicture(report)}`,
  ],
  ["CHILD_SAFETY", ({ targetType }) => `Child safety: only moderators handle these.${hidden[targetType]}`],
  [
    "TARGET_IS_MODERATOR",
    () => "It’s about a moderator. It stayed open when something else was decided, because it needs its own decision.",
  ],
  ["EVENT_UNDER_REVIEW", () => "It put the event under review: no joins and no new photos until that is lifted."],
  ["TARGET_IS_EVENT", () => "It’s about the event itself, which its organizers can’t judge."],
  ["TARGET_IS_SOLE_ORGANIZER", () => "The person reported is the event’s only organizer and can’t judge it."],
  ["TARGET_IS_ORGANIZER", () => "The person reported organizes the event and can’t judge it."],
  ["TARGET_DELETED", () => "What it was about is deleted, but the report is too serious to close by itself."],
  ["SEVERE_DISMISSED", () => "An organizer dismissed it, or removed who filed it. Moderators check the serious ones."],
  ["GALLERY_CLOSED", () => "The gallery is closed, so organizers can’t see the photos any more."],
  ["ORGANIZER_TIMEOUT", () => "Organizers left it open for 24 hours."],
  ["HIDE_THRESHOLD_REACHED", () => "Enough members reported the photo to hide it."],
  ["SEVERE_REASON", () => "Moderators hear about nudity and violence right away."],
];

/** Every reason it is here, the most telling first. */
export const describeEscalations = (report: Pick<ReportListItem, "targetType" | "escalationReasons">): string[] => {
  const reasons = new Set(report.escalationReasons);
  // The only organizer is an organizer too, and hearing it once is enough.
  if (reasons.has("TARGET_IS_SOLE_ORGANIZER")) reasons.delete("TARGET_IS_ORGANIZER");
  // The API gives both of these for the two gravest reasons, and only the first says something about them.
  if (reasons.has("INTIMATE_IMAGE") || reasons.has("CHILD_SAFETY")) reasons.delete("SEVERE_REASON");

  const known = escalations.filter(([reason]) => reasons.has(reason)).map(([, text]) => text(report));
  return known.length > 0 ? known : ["With the moderators, for a reason this dashboard doesn’t know yet."];
};

const outcomes = { ACTIONED: "Upheld", DISMISSED: "Dismissed", TARGET_GONE: "No Verdict" } as const;

export const describeOutcome = (status: Exclude<ReportListItem["status"], "OPEN">) => outcomes[status];

const removed = { PHOTO: "Photo", EVENT: "Reported cover", MEMBER: "Reported picture" } as const;

type Closed = Pick<ReportListItem, "targetType" | "closedReason" | "closedByRole" | "resolvedById">;

/** How a report closed. The API says in which role someone closed it, and never who, so only "you" is a person. */
export const describeClosing = ({ targetType, closedReason, closedByRole, resolvedById }: Closed, staffId: string) => {
  const moderator = resolvedById === staffId ? "you" : "a moderator";
  const by = closedByRole === "PLATFORM" ? ` by ${moderator}` : closedByRole === "ORGANIZER" ? " by an organizer" : "";

  switch (closedReason) {
    case "PHOTO_REMOVED":
      return `${removed[targetType]} removed${by}.`;
    case "MEMBER_REMOVED":
      if (closedByRole === "PLATFORM") return `Upheld${by}. The member was removed from the event.`;
      return `Member removed from the event${by}.`;
    case "ACCOUNT_SUSPENDED":
      return `Upheld${by}. The account was suspended.`;
    case "EVENT_SUSPENDED":
      return `Upheld${by}. The event was suspended.`;
    case "EVENT_DELETED":
      return closedByRole === "SYSTEM"
        ? "The event was deleted before anyone decided."
        : `Upheld${by}. The event was deleted.`;
    case "DISMISSED":
      return `Dismissed${by}.`;
    case "REPORTER_REMOVED":
      return `The person who filed it was removed from the event${by}.`;
    case "REPLACED":
      return "The person who filed it reported the same thing again for a more serious reason. That report replaced it.";
    case "PHOTO_DELETED":
      return closedByRole === "SUBJECT"
        ? "The person who added the photo deleted it before anyone decided."
        : "The photo was deleted before anyone decided.";
    case "ACCOUNT_DELETED":
      if (closedByRole === "PLATFORM") return `Upheld${by}. The account was already deleted.`;
      return "The account was deleted before anyone decided.";
    default:
      return `Closed${by}. The reason isn’t known.`;
  }
};

/** What passing `dueAt` means. An organizers' report isn't late for a moderator yet: it only moves to them. */
export const describeOverdue = ({
  queue,
  removalDueAt,
}: {
  queue: ReportListItem["queue"] | "UNKNOWN";
  removalDueAt?: string | null;
}) => {
  if (removalDueAt) return "Past Legal Limit";
  return queue === "ORGANIZERS" ? "Due to Move" : "Overdue";
};
