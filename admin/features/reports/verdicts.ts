import { EMPTY_EVENT_GOES } from "@/features/events/empty-event";
import { LEFT_OPEN } from "@/features/events/event-changes";
import { describeSubject, isModeratorsOnly, nameTarget } from "@/features/reports/describe-report";
import { isHeld } from "@/features/reports/holds";
import { isAboutPicture, keepsPicture } from "@/features/reports/reported-picture";
import type { Report } from "@/lib/api/reports";
import { confirmWord } from "@/lib/confirm-word";
import { countPhotos } from "@/lib/format-count";

export type Verdict = {
  value: "REMOVE_PHOTO" | "REMOVE_MEMBER" | "SUSPEND_EVENT" | "UPHOLD" | "DISMISS";
  /** Verb + Noun: the choice, the button and the dialog's title. */
  label: string;
  description: string;
  /** What the dialog says will happen, a paragraph each. */
  consequences: string[];
  /** What to say once it is done. */
  done: string;
  /** Set when it can't be undone: what to type first. */
  finalWord: string | null;
  /** What to read before anything else. */
  warning?: { title: string; text: string };
  /** Set when the verdict also decides about the member's other photos: what is chosen, and what to type to delete them. */
  otherPhotos?: { initial: "KEEP" | "DELETE"; finalWord: string };
  /** For a dismissal: what the page showed. The API refuses it when more goes with it now, or a newer report. */
  shown?: { loss: Report["lossIfDismissed"]; newestTargetReportAt: Report["newestTargetReportAt"] };
};

type Decided = Pick<
  Report,
  | "targetType"
  | "photoId"
  | "eventId"
  | "eventTitle"
  | "eventHasAnotherCover"
  | "memberHasAnotherPicture"
  | "reason"
  | "reportedUserId"
  | "evidence"
  | "escalationReasons"
  | "authorityReportedAt"
  | "holdUntil"
  | "lossIfDismissed"
  | "newestTargetReportAt"
>;

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const NOT_TOLD_WHY = "is told, but not why.";

/** Whoever added the photo or is a member, or else the event. */
const wordFor = ({ targetType, evidence, eventTitle }: Decided, action: string) =>
  confirmWord((targetType !== "EVENT" && evidence?.subjectUsername) || eventTitle, action);

/** Every report about a moderator needs its own decision, whatever else is decided. */
const IF_MODERATOR = {
  PHOTO: "If it is a moderator’s photo, all the others stay open.",
  MEMBER: "If they are a moderator, all the others about them stay open.",
};

/** The other reports on the same photo are decided with this one. Child safety is only decided by child safety. */
const othersUpheld = ({ targetType, reason }: Decided) =>
  targetType === "PHOTO"
    ? `Other open reports on this photo close as upheld too${
        reason === "CHILD_SAFETY" ? "" : ", except those for child safety"
      }. ${IF_MODERATOR.PHOTO} ${EMPTY_EVENT_GOES}`
    : `Other reports of this cover as an intimate image close as upheld too, unless a moderator set it, or organizes the event or used to. The event’s other reports stay open. ${EMPTY_EVENT_GOES}`;

/** The same for a member. A photo's child-safety report says nothing about one on the person, so that stays open. */
const othersAboutMemberUpheld = ({ targetType, reason }: Decided) => {
  const isPhoto = targetType === "PHOTO";
  // Each on the person's own profile picture, so none of these verdicts is about it.
  const kept =
    reason !== "CHILD_SAFETY"
      ? "for child safety or of their profile picture as an intimate image"
      : isPhoto
        ? "about them as a member for child safety or of their profile picture as an intimate image"
        : "of their profile picture as an intimate image";
  return `Other open reports about them as a member${isPhoto ? ", and on this photo," : ""} close as upheld too, except those ${kept}. ${IF_MODERATOR.MEMBER} ${EMPTY_EVENT_GOES}`;
};

const ourCopy = ({ reason }: Decided, isKept: boolean) => {
  if (reason === "CHILD_SAFETY") return "Our own copy stays as evidence";
  return isKept ? "Our own copy stays while it is held" : "Our own copy is deleted too";
};

/** The photo went without a verdict, such as by whoever added it. Of the worst kinds, copies elsewhere are still up. */
const upholdWithoutPhoto = (report: Decided, now: number): Verdict => {
  const isEverywhere = isModeratorsOnly(report.reason);
  const label = "Uphold Report";
  return {
    value: "REMOVE_PHOTO",
    label,
    description: isEverywhere
      ? "The photo is already deleted from this event. This deletes every identical photo elsewhere."
      : "The photo is already deleted. This closes the report as upheld.",
    consequences: [
      isEverywhere
        ? `The photo itself is already deleted. Every identical photo in other events is deleted for everyone. ${ourCopy(report, isHeld(report, now))}, and the same file can’t be uploaded again.`
        : "The photo itself is already deleted.",
      othersUpheld(report),
    ],
    done: `The report on ${nameTarget(report)} is upheld.`,
    finalWord: isEverywhere ? wordFor(report, label) : null,
  };
};

const newCoverStays = (hasAnotherCover: boolean | null): string[] => {
  // Everglow doesn't know.
  if (hasAnotherCover === null) return ["If an organizer has replaced the cover since, the new one stays."];
  return hasAnotherCover
    ? ["The event has another cover now, which stays. If it has to go too, remove it on the event’s page."]
    : [];
};

const removePhoto = (report: Decided, now: number): Verdict => {
  const { targetType, photoId, eventTitle, reason, reportedUserId, eventHasAnotherCover } = report;
  if (targetType === "PHOTO" && !photoId) return upholdWithoutPhoto(report, now);

  const thing = targetType === "EVENT" ? "cover" : "photo";
  const label = `Remove ${capitalized(thing)}`;
  const isKept = isHeld(report, now);
  const base = {
    value: "REMOVE_PHOTO",
    label,
    done:
      targetType === "EVENT"
        ? `The reported cover of “${eventTitle}” is removed.`
        : `${capitalized(nameTarget(report))} is removed.`,
    finalWord: wordFor(report, label),
  } as const;
  // Nobody is told about a cover, and nobody is left to tell once the account is deleted.
  const told = targetType === "PHOTO" && reportedUserId ? [`Whoever added it ${NOT_TOLD_WHY}`] : [];

  if (reason === "NON_CONSENSUAL_INTIMATE_IMAGE") {
    return {
      ...base,
      description: `Takes it out of the event, with every identical photo elsewhere. ${ourCopy(
        report,
        isKept,
      )}, and the same file can’t be uploaded again.`,
      consequences: [
        `The ${thing} and every identical photo in other events are deleted for everyone. Only a fingerprint is kept${
          isKept ? ", and our own copy until the hold ends," : ""
        } to refuse the file next time.`,
        ...(targetType === "EVENT" ? newCoverStays(eventHasAnotherCover) : told),
        ...(targetType === "EVENT"
          ? ["If the event is under review, that goes on. End it on the event’s page when everything is decided."]
          : []),
        othersUpheld(report),
      ],
    };
  }
  if (reason === "CHILD_SAFETY") {
    return {
      ...base,
      description: "Takes it out of the event, with every identical photo elsewhere. Our own copy stays as evidence.",
      consequences: [
        "The photo and every identical photo in other events are deleted for everyone. Our own copy stays as evidence, and the same file can’t be uploaded again.",
        reportedUserId
          ? "Whoever added it stays in the event, and is told that it was removed, but not why."
          : "The account that added it is already deleted.",
        othersUpheld(report),
      ],
    };
  }
  return {
    ...base,
    description: "Takes it out of the event. Our own copy stays as evidence for a year.",
    consequences: [
      [`The photo is deleted from “${eventTitle}” for everyone.`, ...told].join(" "),
      othersUpheld(report),
    ],
  };
};

const HIDDEN_UNLESS_FREE = "unless another open report or a suspension hides it";

/** The last of these to close shows the picture again, however it closes (docs/moderation.md §5). */
const hidesPicture = (report: Decided) =>
  keepsPicture(report) && isModeratorsOnly(report.reason) && report.reportedUserId !== null;

/** Whether they have a picture now isn't known here. */
const pictureIsBack = (report: Decided): string[] =>
  hidesPicture(report) ? [`If they have a profile picture, everyone sees it again, ${HIDDEN_UNLESS_FREE}.`] : [];

const EVERY_COPY = "every identical photo, cover and profile picture on Everglow";

/** The picture belongs to the account, so this works without the event, and counts in every event. */
const removePicture = (report: Decided, now: number): Verdict => {
  const { reason, reportedUserId } = report;
  const isEverywhere = isModeratorsOnly(reason);
  const isGone = reportedUserId === null;
  // A child-safety report about a deleted account can be upheld without this too, so the two need their own names.
  const isOnlyUpheld = isGone || (report.memberHasAnotherPicture === true && !isEverywhere);
  const label = isOnlyUpheld && !canUphold(report) ? "Uphold Report" : isGone ? "Remove Copies" : "Remove Picture";
  const subject = describeSubject(report);
  const copies = `${ourCopy(report, isHeld(report, now))}, and the same file can’t be uploaded again.`;
  const others = `Other open reports of this picture for nudity${
    reason === "NON_CONSENSUAL_INTIMATE_IMAGE" ? " or as an intimate image" : ""
  } close as upheld too, in every event. Every other report about them stays open. If they are a moderator, so do those of this picture. ${EMPTY_EVENT_GOES}`;

  if (isGone) {
    return {
      value: "REMOVE_PHOTO",
      label,
      description: isEverywhere
        ? `The account and its picture are already deleted. This deletes ${EVERY_COPY}.`
        : "The account and its picture are already deleted. This closes the report as upheld.",
      consequences: [
        isEverywhere
          ? `The account and its picture are already deleted. Now ${EVERY_COPY} is deleted for everyone. ${copies}`
          : "The account and its picture are already deleted.",
        others,
      ],
      done: `The report on ${nameTarget(report)} is upheld.`,
      finalWord: isEverywhere ? wordFor(report, label) : null,
    };
  }
  // The reported one left the profile when they set the new one. Nobody has looked at that.
  if (report.memberHasAnotherPicture) {
    const left = "The reported picture is no longer on their profile.";
    return {
      value: "REMOVE_PHOTO",
      label,
      description: isEverywhere
        ? `${left} This deletes ${EVERY_COPY}. ${copies}`
        : `${left} This closes the report as upheld.`,
      consequences: [
        isEverywhere
          ? `The reported picture is no longer on the profile of ${subject}. Now ${EVERY_COPY} is deleted for everyone. ${copies}`
          : `The reported picture is no longer on the profile of ${subject}.`,
        `Their new profile picture stays${isEverywhere ? ", unless it is the same file" : ""}. Nobody has decided about it yet.${
          hidesPicture(report) ? ` Everyone can see it then, ${HIDDEN_UNLESS_FREE}.` : ""
        }`,
        "They stay in their events, and aren’t told.",
        others,
      ],
      done: `The report on ${nameTarget(report)} is upheld.`,
      finalWord: isEverywhere ? wordFor(report, label) : null,
    };
  }
  return {
    value: "REMOVE_PHOTO",
    label,
    description: isEverywhere
      ? `Takes it off their profile, with ${EVERY_COPY}. ${copies}`
      : "Takes it off their profile. Our own copy stays as evidence for a year.",
    consequences: [
      isEverywhere
        ? `The reported picture is deleted from the profile of ${subject}, and so is ${EVERY_COPY}. ${copies}`
        : `The reported picture is deleted from the profile of ${subject}, in every event.`,
      "They stay in their events. They see that the picture is gone, but aren’t told why.",
      others,
    ],
    done: `The reported picture of ${subject} is removed.`,
    finalWord: wordFor(report, label),
  };
};

/** What becomes of the reported photo and its copies when whoever added it is removed. */
const photoGoesWith = (report: Decided, now: number): string[] => {
  const { targetType, photoId, reason } = report;
  if (targetType !== "PHOTO") return [];
  if (!isModeratorsOnly(reason)) return photoId ? ["The reported photo is deleted."] : [];
  const goes = photoId
    ? "The reported photo and every identical photo in other events are deleted."
    : "The reported photo is already deleted. Every identical photo in other events is deleted too.";
  return [`${goes} ${ourCopy(report, isHeld(report, now))}.`];
};

const removeMember = (report: Decided, now: number): Verdict => {
  const { targetType, photoId, eventTitle, reason, escalationReasons } = report;
  const subject = describeSubject(report);
  const photoGoes = photoGoesWith(report, now);
  const label = "Remove Member";
  const finalWord = wordFor(report, label);

  return {
    value: "REMOVE_MEMBER",
    label,
    description: escalationReasons.includes("TARGET_IS_SOLE_ORGANIZER")
      ? `Takes ${subject} out of this event. That isn’t possible while they are its only organizer: suspend the event or the account instead.`
      : `Takes ${subject} out of this event and bans them from joining again. ${
          targetType === "PHOTO" && photoId ? "The reported photo goes too, and you" : "You"
        } choose whether their other photos stay.`,
    consequences: [
      `${capitalized(subject)} is removed from “${eventTitle}” and can’t join it again, unless an organizer lifts the ban. They are told, but not why.`,
      ...photoGoes,
      ...(keepsPicture(report)
        ? [
            `Their profile picture stays, and this report closes.${
              // That would leave a newer one where it is.
              report.memberHasAnotherPicture ? "" : " If the picture has to go, choose Remove Picture instead."
            }`,
          ]
        : []),
      ...pictureIsBack(report),
      othersAboutMemberUpheld(report),
      "Reports they filed in this event stop counting if the organizers still have them: those for nudity or violence, and those about a moderator, come to moderators, the others close as dismissed.",
    ],
    done: `${capitalized(subject)} is removed from “${eventTitle}”.`,
    // The ban can be lifted again. A photo doesn't come back.
    finalWord: photoGoes.length > 0 ? finalWord : null,
    otherPhotos: { initial: reason === "CHILD_SAFETY" ? "DELETE" : "KEEP", finalWord },
  };
};

export const suspendEvent = ({ eventTitle }: Pick<Decided, "eventTitle">): Verdict => ({
  value: "SUSPEND_EVENT",
  label: "Suspend Event",
  description: "Hides its photos, cover and description from everyone in it, and stops all changes.",
  consequences: [
    `Nobody in “${eventTitle}” can see its photos, cover or description, or change anything. Its open reports about the event itself close as upheld, ${LEFT_OPEN}`,
    "Its photos are kept for as long as it is suspended, also when its gallery closes meanwhile, unless nobody is in it any more. A moderator can restore the event on its page. A gallery that was still open then gets back the days it lost, rounded up to whole days.",
  ],
  done: `“${eventTitle}” is suspended.`,
  finalWord: null,
});

/** What an upheld report does, and what has to be done before one on a person or an event can be. */
const upheldOnce = (report: Decided) => {
  const { targetType, eventId, reportedUserId } = report;
  if (eventId === null) return "Closes this report as right. The event is already deleted.";
  if (targetType === "EVENT") return "Closes this report as right, once the event is suspended.";
  if (reportedUserId === null) return "Closes this report as right. The account is already deleted.";
  return `Closes this report as right, once ${describeSubject(report)} is removed from the event or their account is suspended.`;
};

/** A photo and an intimate image have their removal, which upholds the report too. Most others close with what is done. */
const canUphold = ({ targetType, reason, escalationReasons }: Decided) =>
  targetType !== "PHOTO" &&
  reason !== "NON_CONSENSUAL_INTIMATE_IMAGE" &&
  (reason === "CHILD_SAFETY" || escalationReasons.includes("TARGET_IS_MODERATOR"));

const upholdReport = (report: Decided): Verdict => {
  const { eventTitle, lossIfDismissed } = report;
  const label = "Uphold Report";
  // All that is certain: nobody is in the event, and only reports or a review keep it. Upholding closes fewer reports
  // than a dismissal and ends no review, so this can't say that the event goes with this one.
  const canLoseEvent = lossIfDismissed?.event === true;
  return {
    value: "UPHOLD",
    label,
    description: upheldOnce(report),
    consequences: [
      "The report closes as upheld. That by itself removes nothing and tells nobody.",
      ...pictureIsBack(report),
      ONLY_THIS_ONE,
      ...(canLoseEvent
        ? [
            `Nobody is in “${eventTitle}” any more. Once no open report or review keeps it, it is deleted for good within a day, with everything in it, unless someone joins it first.`,
          ]
        : []),
    ],
    done: `The report on ${nameTarget(report)} is upheld.`,
    finalWord: canLoseEvent ? confirmWord(eventTitle, label) : null,
  };
};

/** One report of these kinds hides a photo or a cover by itself. */
const hidesAtOnce = (reason: Decided["reason"]) =>
  isModeratorsOnly(reason) || reason === "NUDITY_OR_SEXUAL" || reason === "VIOLENCE";

const wasHiddenFromAll = ({ reason, escalationReasons }: Decided) =>
  hidesAtOnce(reason) || escalationReasons.includes("HIDE_THRESHOLD_REACHED");

const DISMISS_REPORT = "Dismiss Report";

const LETS_GO = "the gallery has closed or nobody is in the event any more";

const ONLY_THIS_ONE = "Only this report closes.";

const alsoDismissed = (report: Decided) => {
  const { targetType, reason, reportedUserId, eventId } = report;
  if (targetType === "PHOTO") return "Other open reports on this photo close as dismissed too";
  const ofPicture = `of this picture ${reason === "NUDITY_OR_SEXUAL" ? "for nudity" : "as an intimate image"} in every event`;
  // Once the account or the event is deleted, only the picture still says which reports belong together.
  if (reportedUserId === null || eventId === null)
    return isAboutPicture(report)
      ? `Other open reports ${ofPicture} close as dismissed too`
      : "Only this report closes";
  const them = "about them as a member in this event";
  return `Other open reports ${isAboutPicture(report) ? `${them}, and those ${ofPicture},` : them} close as dismissed too`;
};

/** A dismissal decides the other reports on the same photo or member too, but never one of the worst kinds. */
const othersDismissed = (report: Decided, isHidden = false) => {
  const { targetType, reason } = report;
  if (targetType === "EVENT") return `${ONLY_THIS_ONE} Other open reports about the event stay open.`;
  const others = alsoDismissed(report);
  const isAlone = report.reportedUserId === null || report.eventId === null;
  if (targetType === "MEMBER" && isAlone) {
    if (!isAboutPicture(report)) return ONLY_THIS_ONE;
    return `${others}. Every other report about them stays open. If they are a moderator, so do those of this picture.`;
  }
  const kept = [
    ...(reason === "CHILD_SAFETY" ? [] : ["for child safety"]),
    ...(reason === "NON_CONSENSUAL_INTIMATE_IMAGE" ? [] : ["as an intimate image"]),
    // Nobody looked at that one.
    ...(targetType === "MEMBER" ? [`when they had ${keepsPicture(report) ? "another" : "a"} profile picture`] : []),
  ].join(" or ");
  return `${others}. If someone reported ${targetType === "MEMBER" ? "them" : "it"} ${kept}, that report stays open${
    isHidden ? ", and the photo stays hidden" : ""
  }. ${IF_MODERATOR[targetType]}`;
};

const COVER_IS_BACK = "shows again for everyone in the event, unless another open report hides it";

/** What a dismissal says besides what it deletes. */
const closedByLoss = (report: Decided) => [
  ...pictureIsBack(report),
  report.targetType === "EVENT" ? ONLY_THIS_ONE : `${alsoDismissed(report)}.`,
  `The person who reported ${report.targetType === "MEMBER" ? "them" : "it"} isn’t told.`,
];

/** Where a dismissal can delete something. One on a profile picture closes reports in the person's other events too. */
const placeOf = (report: Decided) =>
  `“${report.eventTitle}”${isAboutPicture(report) ? " or another event where this picture was reported" : ""}`;

/** The gallery has closed, and only the reports this closes still keep these photos. */
const dismissWithPhotos = (report: Decided, count: number): Verdict => {
  const { targetType, photoId, reason } = report;
  // One photo is the reported one: a report keeps no other.
  const isThePhoto = targetType === "PHOTO" && photoId !== null && count === 1;
  const photos = isThePhoto ? "the photo" : countPhotos(count);
  const [are, them] = count === 1 ? ["is", "it"] : ["are", "them"];

  return {
    value: "DISMISS",
    label: DISMISS_REPORT,
    description: `As of now, ${photos} ${are} then deleted for good: the gallery has closed, and nothing else keeps ${them}.`,
    consequences: [
      `As of now, ${photos} in ${placeOf(report)} ${are} deleted for good within an hour, because the gallery has closed. Only the reports this closes still keep ${them}.`,
      ...(targetType === "EVENT" && reason === "NON_CONSENSUAL_INTIMATE_IMAGE"
        ? [`The event’s cover ${COVER_IS_BACK}.`]
        : []),
      ...closedByLoss(report),
    ],
    // Without the number, which may have changed by then.
    done: `The report on ${nameTarget(report)} is dismissed. ${
      isThePhoto ? "The photo is" : "Photos that only it kept are"
    } deleted within an hour.`,
    finalWord: wordFor(report, DISMISS_REPORT),
  };
};

/** The same when the reports it closes are in several events: Everglow doesn't say which one goes. */
const dismissWithSomeEvent = (report: Decided, count: number): Verdict => {
  const goes = count > 0 ? `, and so are ${countPhotos(count)}` : "";
  return {
    value: "DISMISS",
    label: DISMISS_REPORT,
    description: `As of now, a whole event is then deleted for good${goes}: nobody is in it any more, and nothing else keeps it.`,
    consequences: [
      `As of now, an event is deleted for good within a day, unless someone joins it first${goes}. It is ${placeOf(report)}. Nobody is in it any more, and only what this closes still keeps it.`,
      ...closedByLoss(report),
    ],
    done: `The report on ${nameTarget(report)} is dismissed. The event that only it kept is deleted within a day, unless someone joins it first.`,
    finalWord: wordFor(report, DISMISS_REPORT),
  };
};

/** Nobody is in the event any more, and only the reports this closes, or the review they keep up, still keep it. */
const dismissWithEvent = (report: Decided, count: number): Verdict => {
  const { eventTitle } = report;
  if (isAboutPicture(report)) return dismissWithSomeEvent(report, count);
  const photos = count > 0 ? ` with its ${countPhotos(count)}` : "";

  return {
    value: "DISMISS",
    label: DISMISS_REPORT,
    description: `As of now, the whole event${photos} is then deleted for good: nobody is in it any more, and nothing else keeps it.`,
    consequences: [
      `As of now, “${eventTitle}”${photos} is deleted for good within a day, unless someone joins it first. Nobody is in it any more, and only what this closes still keeps it.`,
      ...closedByLoss(report),
    ],
    done: `The report on ${nameTarget(report)} is dismissed. The event is deleted within a day, unless someone joins it first.`,
    // The event goes, whatever the report is about.
    finalWord: confirmWord(eventTitle, DISMISS_REPORT),
  };
};

/** For when the API doesn't say what goes. Not why it doesn't: that can be about the person looking. */
const withPossibleLoss = (verdict: Verdict): Verdict => ({
  ...verdict,
  description: `${verdict.description} If ${LETS_GO}, photos or the whole event may be deleted for good.`,
  warning: {
    title: "Photos May Be Deleted",
    text: `If ${LETS_GO}, dismissing this report can delete photos or the whole event for good.`,
  },
});

/** What was reported can be gone while its report is still open. Then nothing stays, and nothing comes back. */
const alreadyDeleted = ({ targetType, photoId, reportedUserId, eventId }: Decided) => {
  if (targetType === "PHOTO") return photoId === null ? "The photo is already deleted and stays so." : null;
  if (eventId === null) return "The event is already deleted and stays so.";
  return targetType === "MEMBER" && reportedUserId === null ? "Their account is already deleted and stays so." : null;
};

const dismissWithoutLoss = (report: Decided): Verdict => {
  const { targetType, eventTitle, reason, escalationReasons } = report;
  const base = {
    value: "DISMISS",
    label: DISMISS_REPORT,
    done: `The report on ${nameTarget(report)} is dismissed.`,
    finalWord: null,
  } as const;
  const gone = alreadyDeleted(report);
  if (gone) {
    const text = `Closes the report without a finding. ${gone}`;
    return { ...base, description: text, consequences: [text, ...pictureIsBack(report), othersDismissed(report)] };
  }
  if (targetType === "MEMBER") {
    const isBack = pictureIsBack(report);
    return {
      ...base,
      description: `They stay in the event, and so do their photos.${isBack.length > 0 ? " Their profile picture shows again." : ""}`,
      consequences: [
        `${capitalized(describeSubject(report))} stays in “${eventTitle}”. The person who reported them isn’t told.`,
        ...isBack,
        othersDismissed(report),
      ],
    };
  }
  if (targetType === "EVENT") {
    const isCover = reason === "NON_CONSENSUAL_INTIMATE_IMAGE";
    const isUnderReview = escalationReasons.includes("EVENT_UNDER_REVIEW");
    return {
      ...base,
      description: isCover ? `The cover stays. It ${COVER_IS_BACK}.` : "The event stays as it is.",
      consequences: [
        `“${eventTitle}” stays${isCover ? `. Its cover ${COVER_IS_BACK}` : " as it is"}.${
          !isCover && hidesAtOnce(reason) ? ` If it has a cover, that ${COVER_IS_BACK}.` : ""
        }${
          isUnderReview ? " If this is the last open report about it, people can join and add photos again." : ""
        } The person who reported it isn’t told.`,
        othersDismissed(report),
      ],
    };
  }
  const isBack = wasHiddenFromAll(report);
  return {
    ...base,
    description: isBack
      ? "The photo stays and shows again for everyone in the event."
      : "The photo stays in the event.",
    consequences: [
      `The photo ${isBack ? "becomes visible to everyone in" : "stays in"} “${eventTitle}”${
        isBack ? " again" : ""
      }. The person who reported it isn’t told.`,
      othersDismissed(report, isBack),
    ],
  };
};

const dismiss = (report: Decided): Verdict => {
  const loss = report.lossIfDismissed;
  if (loss === null) return withPossibleLoss(dismissWithoutLoss(report));
  if (loss.event) return dismissWithEvent(report, loss.photos);
  return loss.photos > 0 ? dismissWithPhotos(report, loss.photos) : dismissWithoutLoss(report);
};

const REPORT_FIRST = {
  title: "Report It First",
  text: "No report to the authorities is recorded here. If this is child sexual abuse material, report it first. Then record the number with Record Authority Report, under Keep as Evidence.",
};

/** A suspension leaves a report open that can be upheld, so that is the next step. */
const suspendReported = (report: Decided): Verdict => {
  const suspension = suspendEvent(report);
  if (!canUphold(report)) return suspension;
  return {
    ...suspension,
    consequences: [...suspension.consequences, "This report stays open. Uphold it afterwards."],
    done: `${suspension.done} This report is still open: uphold it next.`,
  };
};

/** What the report is most likely about comes first: the picture, or what the person does. */
const againstMember = (report: Decided, now: number): Verdict[] => {
  const { reason, reportedUserId, eventId } = report;
  // Removing the member says nothing about the picture, and an intimate image needs an answer of its own.
  const isMemberOffered = reportedUserId && eventId && reason !== "NON_CONSENSUAL_INTIMATE_IMAGE";
  const member = isMemberOffered ? [removeMember(report, now)] : [];
  // Once the account is gone, this only closes the report, unless copies are left to delete. Uphold Report does that too.
  const isPictureOffered = keepsPicture(report) && (reportedUserId || isModeratorsOnly(reason) || !canUphold(report));
  const picture = isPictureOffered ? [removePicture(report, now)] : [];
  return isModeratorsOnly(reason) || reason === "NUDITY_OR_SEXUAL" ? [...picture, ...member] : [...member, ...picture];
};

const upheldVerdicts = (report: Decided, now: number): Verdict[] => {
  const { targetType, reason, reportedUserId, eventId } = report;
  const uphold = canUphold(report) ? [upholdReport(report)] : [];

  if (targetType === "EVENT") {
    // Suspending an event leaves a report of an intimate image open: its cover needs an answer of its own.
    if (reason === "NON_CONSENSUAL_INTIMATE_IMAGE") return [removePhoto(report, now)];
    return [...(eventId === null ? [] : [suspendReported(report)]), ...uphold];
  }

  if (targetType === "MEMBER") return [...againstMember(report, now), ...uphold];
  const member = reportedUserId === null || eventId === null ? [] : [removeMember(report, now)];
  // The runbook has child safety take the member with everything they added.
  return reason === "CHILD_SAFETY" ? [...member, removePhoto(report, now)] : [removePhoto(report, now), ...member];
};

/** What a moderator can decide about an open report, the likeliest first. The API has the last word on each. */
export const verdictsFor = (report: Decided, now: number): Verdict[] => {
  const isReportMissing = report.reason === "CHILD_SAFETY" && report.authorityReportedAt === null;
  const upheld = upheldVerdicts(report, now);
  const { lossIfDismissed: loss, newestTargetReportAt } = report;
  return [
    ...(isReportMissing ? upheld.map((verdict) => ({ ...verdict, warning: REPORT_FIRST })) : upheld),
    { ...dismiss(report), shown: { loss, newestTargetReportAt } },
  ];
};
