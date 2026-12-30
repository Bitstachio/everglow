import { describe, expect, it } from "vitest";
import { EMPTY_EVENT_GOES } from "@/features/events/empty-event";
import { verdictsFor } from "@/features/reports/verdicts";
import { sampleReport } from "@/testing/sample-report";

const now = Date.parse("2026-12-18T10:00:00.000Z");
const verdicts = (...args: Parameters<typeof sampleReport>) => verdictsFor(sampleReport(...args), now);
const labels = (...args: Parameters<typeof sampleReport>) => verdicts(...args).map(({ label }) => label);
const text = (...args: Parameters<typeof sampleReport>) => JSON.stringify(verdicts(...args)[0]);

describe("verdictsFor", () => {
  it.each([
    ["a photo", {}, ["Remove Photo", "Remove Member", "Dismiss Report"]],
    ["a photo that is gone", { photoId: null }, ["Uphold Report", "Remove Member", "Dismiss Report"]],
    ["a photo by a deleted account", { reportedUserId: null }, ["Remove Photo", "Dismiss Report"]],
    ["a member", { targetType: "MEMBER", reason: "HARASSMENT" }, ["Remove Member", "Dismiss Report"]],
    ["a deleted member", { targetType: "MEMBER", reason: "HARASSMENT", reportedUserId: null }, ["Dismiss Report"]],
    ["an event", { targetType: "EVENT", reason: "SPAM", reportedUserId: null }, ["Suspend Event", "Dismiss Report"]],
    ["a cover", { targetType: "EVENT", reportedUserId: null }, ["Remove Cover", "Dismiss Report"]],
    ["child safety, the member first", { reason: "CHILD_SAFETY" }, ["Remove Member", "Remove Photo", "Dismiss Report"]],
  ] as const)("offers what the API takes for %s", (_name, changes, expected) => {
    const report = "photoId" in changes ? { ...changes, reason: "VIOLENCE" as const } : changes;
    expect(labels(report)).toEqual(expected);
  });

  describe("Uphold Report", () => {
    const MARKED = { escalationReasons: ["TARGET_IS_MODERATOR"] } as const;
    const offered = (changes: Parameters<typeof sampleReport>[0]) =>
      verdicts({ photoId: null, ...changes }).find(({ value }) => value === "UPHOLD");

    it.each([
      ["a member, for child safety", { targetType: "MEMBER", reason: "CHILD_SAFETY" }],
      ["an event, for child safety", { targetType: "EVENT", reason: "CHILD_SAFETY" }],
      ["a moderator", { targetType: "MEMBER", reason: "SPAM", ...MARKED }],
      ["a moderator's event", { targetType: "EVENT", reason: "OTHER", ...MARKED }],
    ] as const)("is offered for %s", (_name, { ...changes }) => {
      expect(offered(changes as never)).toMatchObject({ label: "Uphold Report", finalWord: null });
    });

    it.each([
      ["any other member", { targetType: "MEMBER", reason: "SPAM" }],
      ["any other event", { targetType: "EVENT", reason: "OTHER" }],
      ["an intimate image", { targetType: "EVENT" }],
      ["a moderator's intimate image", { targetType: "EVENT", ...MARKED }],
      ["a photo, which has its removal", { targetType: "PHOTO", reason: "CHILD_SAFETY", ...MARKED }],
    ] as const)("isn't for %s: the API answers 400", (_name, { ...changes }) => {
      expect(offered(changes as never)).toBeUndefined();
    });

    it("says what has to be done first, or that it is already", () => {
      const said = (changes: object) => offered({ reason: "CHILD_SAFETY", ...changes })!.description;
      expect(said({ targetType: "MEMBER" })).toContain(
        "once @petra.lund is removed from the event or their account is suspended.",
      );
      expect(said({ targetType: "MEMBER", reportedUserId: null })).toContain("The account is already deleted.");
      expect(said({ targetType: "EVENT" })).toContain("as right, once the event is suspended.");
      expect(said({ targetType: "EVENT", eventId: null })).toContain("The event is already deleted.");
    });

    it("asks to report child abuse first", () => {
      const warning = (authorityReportedAt: string | null) =>
        offered({ targetType: "EVENT", reason: "CHILD_SAFETY", authorityReportedAt })!.warning?.title;
      expect(warning(null)).toBe("Report It First");
      expect(warning("2026-12-18T09:00:00.000Z")).toBeUndefined();
    });

    it("says where to record a report to the authorities", () => {
      const { warning } = offered({ targetType: "EVENT", reason: "CHILD_SAFETY", authorityReportedAt: null })!;
      expect(warning?.text).toContain("Record Authority Report, under Keep as Evidence");
    });

    it.each(["MEMBER", "EVENT"] as const)(
      "warns that an event nobody is in can go, for a report on a %s",
      (targetType) => {
        const { consequences, finalWord } = offered({
          targetType,
          reason: "CHILD_SAFETY",
          eventTitle: "Lake weekend",
          lossIfDismissed: { photos: 3, event: true },
        })!;
        expect(consequences.join(" ")).toContain(
          "Nobody is in “Lake weekend” any more. Once no open report or review keeps it, it is deleted for good",
        );
        expect(finalWord).toBe("Lake weekend");
      },
    );

    it.each([
      ["the event stays", { photos: 0, event: false }],
      // A suspension keeps the photos, and a report on a member never held them.
      ["only a dismissal would delete photos", { photos: 3, event: false }],
      ["the API doesn't say", null],
    ])("says nothing of the event when %s", (_name, lossIfDismissed) => {
      const { consequences, finalWord } = offered({ targetType: "EVENT", reason: "CHILD_SAFETY", lossIfDismissed })!;
      expect(consequences.join(" ")).not.toContain("deleted");
      expect(finalWord).toBeNull();
    });
  });

  it("deletes a member's other photos to begin with only for child safety", () => {
    const photosOf = (reason: "SPAM" | "CHILD_SAFETY") =>
      verdicts({ reason }).find(({ value }) => value === "REMOVE_MEMBER")!.otherPhotos?.initial;
    expect(photosOf("SPAM")).toBe("KEEP");
    expect(photosOf("CHILD_SAFETY")).toBe("DELETE");
  });

  it("says before a cover is removed that the event has another one", () => {
    const cover = { targetType: "EVENT", reason: "NON_CONSENSUAL_INTIMATE_IMAGE" } as const;
    const said = (eventHasAnotherCover: boolean | null) =>
      verdictsFor(sampleReport({ ...cover, eventHasAnotherCover }), Date.now())[0]!.consequences.join(" ");
    expect(said(true)).toContain("The event has another cover now, which stays.");
    for (const known of [false, null]) expect(said(known)).not.toContain("another cover");
  });

  it("says what was done, and to whom", () => {
    const said = (changes: Parameters<typeof sampleReport>[0]) =>
      verdicts({ eventTitle: "Lake weekend", ...changes }).map(({ done }) => done);
    expect(said({})).toEqual([
      "The photo by @petra.lund is removed.",
      "@petra.lund is removed from “Lake weekend”.",
      "The report on the photo by @petra.lund is dismissed.",
    ]);
    expect(said({ photoId: null, reason: "SPAM" })[0]).toBe("The report on the photo by @petra.lund is upheld.");
    expect(said({ targetType: "EVENT" })[0]).toBe("The reported cover of “Lake weekend” is removed.");
    expect(said({ targetType: "EVENT", reason: "SPAM" })).toEqual([
      "“Lake weekend” is suspended.",
      "The report on “Lake weekend” is dismissed.",
    ]);
  });

  it("says that a suspended event keeps its photos", () => {
    const [suspension] = verdicts({ targetType: "EVENT", reason: "SPAM" });
    expect(suspension!.consequences.join(" ")).toContain("Its photos are kept for as long as it is suspended");
  });

  it("asks to type a word only before something is deleted for good", () => {
    const words = (changes: Parameters<typeof sampleReport>[0]) =>
      Object.fromEntries(verdicts(changes).map(({ value, finalWord }) => [value, finalWord]));
    expect(words({})).toEqual({ REMOVE_PHOTO: "petra.lund", REMOVE_MEMBER: "petra.lund", DISMISS: null });
    // Removing a member deletes nothing by itself: the ban can be lifted.
    expect(words({ targetType: "MEMBER", reason: "SPAM", photoId: null })).toEqual({
      REMOVE_MEMBER: null,
      DISMISS: null,
    });
    expect(words({ photoId: null, reason: "SPAM" })).toMatchObject({ REMOVE_PHOTO: null });
    expect(words({ targetType: "EVENT", reason: "SPAM" })).toEqual({ SUSPEND_EVENT: null, DISMISS: null });
    expect(words({ targetType: "EVENT" })).toMatchObject({ REMOVE_PHOTO: sampleReport().eventTitle });
  });

  it("asks to report child abuse first, until a number is recorded, but never before a dismissal", () => {
    const warnings = (authorityReportedAt: string | null) =>
      verdicts({ reason: "CHILD_SAFETY", authorityReportedAt }).map(({ warning }) => Boolean(warning));
    expect(warnings(null)).toEqual([true, true, false]);
    expect(warnings("2026-12-18T09:00:00.000Z")).toEqual([false, false, false]);
  });

  describe("a dismissal", () => {
    const dismissal = (...args: Parameters<typeof sampleReport>) => verdicts(...args).at(-1)!;

    it("says how many photos go with it, why, and asks for the word", () => {
      const event = dismissal({ targetType: "EVENT", reason: "SPAM", lossIfDismissed: { photos: 1204, event: false } });
      expect(event.description).toBe(
        "As of now, 1,204 photos are then deleted for good: the gallery has closed, and nothing else keeps them.",
      );
      expect(event.consequences[0]).toContain("1,204 photos in “Lake weekend” are deleted for good within an hour");
      expect(event.finalWord).toBe("Lake weekend");
      expect(event.done).toBe(
        "The report on “Lake weekend” is dismissed. Photos that only it kept are deleted within an hour.",
      );
    });

    it("speaks of the reported photo when that is the one", () => {
      const photo = dismissal({ lossIfDismissed: { photos: 1, event: false } });
      expect(photo.description).toContain("the photo is then deleted for good");
      expect(photo.done).toBe(
        "The report on the photo by @petra.lund is dismissed. The photo is deleted within an hour.",
      );
      expect(photo.finalWord).toBe("petra.lund");
      const others = [
        dismissal({
          targetType: "MEMBER",
          reason: "SPAM",
          photoId: null,
          lossIfDismissed: { photos: 1, event: false },
        }),
        dismissal({ reason: "SPAM", photoId: null, lossIfDismissed: { photos: 1, event: false } }),
      ];
      for (const { description } of others) expect(description).toContain("1 photo is then deleted for good");
    });

    it.each([
      [14, "the whole event with its 14 photos is then"],
      [0, "the whole event is then"],
    ])(
      "says that the event itself goes when nobody is in it, with %i photos, and asks for its title",
      (photos, said) => {
        const last = dismissal({ lossIfDismissed: { photos, event: true } });
        expect(last.description).toContain(said);
        expect(last.consequences[0]).toContain("is deleted for good within a day, unless someone joins it first");
        expect(last.done).toContain("The event is deleted within a day");
        expect(last.finalWord).toBe("Lake weekend");
      },
    );

    const targets: [string, Parameters<typeof sampleReport>[0]][] = [
      ["a photo", {}],
      ["a photo that is gone", { reason: "SPAM", photoId: null }],
      ["a member", { targetType: "MEMBER", reason: "SPAM", photoId: null }],
      ["an event", { targetType: "EVENT", reason: "SPAM", escalationReasons: ["EVENT_UNDER_REVIEW"] }],
      ["a cover", { targetType: "EVENT" }],
    ];
    it.each(targets)("never says that %s stays when photos go", (_name, changes) => {
      const { description, consequences } = dismissal({ ...changes, lossIfDismissed: { photos: 3, event: false } });
      expect([description, ...consequences].join(" ")).not.toMatch(/\bstays?\b|becomes visible|add photos/);
    });

    it.each(targets)("never says that %s stays when the event goes", (_name, changes) => {
      const { description, consequences } = dismissal({ ...changes, lossIfDismissed: { photos: 3, event: true } });
      expect([description, ...consequences].join(" ")).not.toMatch(/\bstays?\b|becomes visible|add photos|shows again/);
    });

    it("still says that a reported cover shows again", () => {
      const cover = dismissal({ targetType: "EVENT", lossIfDismissed: { photos: 3, event: false } });
      expect(cover.consequences).toContain(
        "The event’s cover shows again for everyone in the event, unless another open report hides it.",
      );
    });

    it("warns in general when the number isn't known, without a guess at why", () => {
      const unknown = dismissal({ lossIfDismissed: null });
      expect(unknown.warning?.title).toBe("Photos May Be Deleted");
      expect(unknown.description).toContain("photos or the whole event may be deleted for good");
      expect(unknown.finalWord).toBeNull();
      expect(JSON.stringify(unknown)).not.toMatch(/\byou\b|\byour\b|unknown|can’t say/i);
    });

    it("has nothing to warn of when no photo goes", () => {
      const none = dismissal({ lossIfDismissed: { photos: 0, event: false } });
      expect(none.warning).toBeUndefined();
      expect(none.finalWord).toBeNull();
      expect(JSON.stringify(none)).not.toContain("deleted");
    });
  });

  it.each([
    ["photo", { photoId: null }, "The photo is already deleted"],
    ["account", { targetType: "MEMBER", photoId: null, reportedUserId: null }, "Their account is already deleted"],
    ["event", { targetType: "EVENT", photoId: null, eventId: null }, "The event is already deleted"],
    ["member's event", { targetType: "MEMBER", photoId: null, eventId: null }, "The event is already deleted"],
  ] as const)("never says that a deleted %s stays when its report is dismissed", (_name, changes, gone) => {
    const { description, consequences } = verdicts({ reason: "CHILD_SAFETY", ...changes }).at(-1)!;
    const text = [description, ...consequences].join(" ");
    expect(text).toContain(`Closes the report without a finding. ${gone} and stays so.`);
    expect(text).not.toMatch(/stays? in|as it is|shows again/);
  });

  // As ReportsService.resolveAsPlatform in Everglow's API decides them. Check there before changing one.
  describe("the other reports", () => {
    const said = (value: string, changes: Parameters<typeof sampleReport>[0]) =>
      verdicts(changes)
        .find((verdict) => verdict.value === value)!
        .consequences.join(" ");
    const member = { targetType: "MEMBER", photoId: null } as const;

    it("are dismissed with one on the same photo or member, except the worst kinds", () => {
      const dismissed = (changes: Parameters<typeof sampleReport>[0]) => said("DISMISS", changes);
      const photo = "Other open reports on this photo close as dismissed too. If someone reported it";
      expect(dismissed({ reason: "SPAM" })).toContain(`${photo} for child safety or as an intimate image, that report`);
      expect(dismissed({ reason: "CHILD_SAFETY" })).toContain(`${photo} as an intimate image, that report stays open,`);
      expect(dismissed({})).toContain(`${photo} for child safety, that report stays open, and the photo stays hidden.`);
      const them = "Other open reports about them as a member in this event close as dismissed too.";
      expect(dismissed({ ...member, reason: "SPAM" })).toContain(
        `${them} If someone reported them for child safety or as an intimate image or when they had a profile picture, that report stays open.`,
      );
      expect(dismissed({ ...member, reason: "CHILD_SAFETY" })).toMatch(
        new RegExp(
          `${them} If someone reported them as an intimate image or when they had a profile picture, that report stays open. If they are a moderator, all the others about them stay open.$`,
        ),
      );
      expect(dismissed({ reason: "SPAM" })).toContain("If it is a moderator’s photo, all the others stay open.");
    });

    it.each([{ reason: "SPAM" }, { reason: "CHILD_SAFETY" }, {}] as const)(
      "stay open when one about the event is dismissed: %j",
      (changes) => {
        const text = said("DISMISS", { targetType: "EVENT", ...changes });
        expect(text).toContain("Only this report closes. Other open reports about the event stay open.");
        // So one of them can go on hiding the cover.
        expect(text.includes("unless another open report hides it")).toBe(
          !("reason" in changes && changes.reason === "SPAM"),
        );
      },
    );

    const PHOTO = "Other open reports on this photo close as upheld too";
    const MEMBER = "Other open reports about them as a member close as upheld too";
    const BOTH = "Other open reports about them as a member, and on this photo, close as upheld too";
    const OF_PICTURE = "of their profile picture as an intimate image";

    it.each([
      ["REMOVE_PHOTO", { reason: "SPAM" }, `${PHOTO}, except those for child safety.`],
      ["REMOVE_PHOTO", { reason: "CHILD_SAFETY" }, `${PHOTO}.`],
      ["REMOVE_MEMBER", { reason: "SPAM" }, `${BOTH}, except those for child safety or ${OF_PICTURE}.`],
      // Only what is about this photo or this person as such: the photo's report says nothing about one on the person.
      [
        "REMOVE_MEMBER",
        { reason: "CHILD_SAFETY" },
        `${BOTH}, except those about them as a member for child safety or ${OF_PICTURE}.`,
      ],
      ["REMOVE_MEMBER", { ...member, reason: "SPAM" }, `${MEMBER}, except those for child safety or ${OF_PICTURE}.`],
      ["REMOVE_MEMBER", { ...member, reason: "CHILD_SAFETY" }, `${MEMBER}, except those ${OF_PICTURE}.`],
    ] as const)("are upheld with a removal, but not each one: %s %j", (value, changes, text) => {
      expect(said(value, changes)).toContain(`${text} If `);
      expect(said(value, changes)).toMatch(/a moderator(’s photo)?, all the others (about them )?stay open\./);
    });

    it("stay open when a cover goes, but for the same request", () => {
      const text = said("REMOVE_PHOTO", { targetType: "EVENT" });
      expect(text).toContain("too, unless a moderator set it, or organizes the event or used to.");
      expect(text).toContain("The event’s other reports stay open.");
    });

    it("stay open after a suspension if they need their own decision, as this one can", () => {
      const event = { targetType: "EVENT", photoId: null } as const;
      const next = "This report stays open. Uphold it afterwards.";
      expect(said("SUSPEND_EVENT", { ...event, reason: "SPAM" })).toContain("except those for child safety or an");
      expect(said("SUSPEND_EVENT", { ...event, reason: "SPAM" })).not.toContain(next);
      for (const changes of [
        { reason: "CHILD_SAFETY" },
        { reason: "SPAM", escalationReasons: ["TARGET_IS_MODERATOR" as const] },
      ] as const) {
        expect(said("SUSPEND_EVENT", { ...event, ...changes } as never)).toContain(next);
      }
    });

    it.each([
      ["REMOVE_PHOTO", {}],
      ["REMOVE_PHOTO", { photoId: null }],
      ["REMOVE_PHOTO", { targetType: "EVENT" }],
      ["REMOVE_MEMBER", {}],
      ["REMOVE_MEMBER", { ...member, reason: "SPAM" }],
      ["REMOVE_PHOTO", member],
    ] as const)("can be all that kept an event nobody is in: %s %j", (value, changes) => {
      expect(said(value, changes)).toContain(EMPTY_EVENT_GOES);
    });

    it("that a removed member filed stop counting", () => {
      expect(said("REMOVE_MEMBER", { ...member, reason: "SPAM" })).toContain(
        "those for nudity or violence, and those about a moderator, come to moderators, the others close as dismissed",
      );
    });
  });

  it("deletes identical photos elsewhere for the worst kinds, also when the photo itself is gone", () => {
    for (const reason of ["CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] as const) {
      const [uphold, member] = ["REMOVE_PHOTO", "REMOVE_MEMBER"].map((value) =>
        verdicts({ reason, photoId: null }).find((verdict) => verdict.value === value)!,
      );
      for (const verdict of [uphold!, member!]) {
        expect(verdict.consequences.join(" ")).toContain("Every identical photo in other events is deleted");
        expect(verdict.finalWord).toBe("petra.lund");
      }
      expect(uphold!.label).toBe("Uphold Report");
    }
    expect(text({ reason: "SPAM", photoId: null })).not.toContain("identical");
  });

  it("says who is told about a removed photo", () => {
    for (const reason of ["SPAM", "CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] as const) {
      const said = (changes = {}) =>
        JSON.stringify(verdicts({ reason, ...changes }).find(({ value }) => value === "REMOVE_PHOTO"));
      expect(said()).toMatch(/is told.*but not why/);
      expect(said({ reportedUserId: null })).not.toContain("is told");
    }
    expect(text({ targetType: "EVENT" })).not.toContain("is told");
  });

  it("says that an intimate image's own copy goes too, unless a hold keeps it", () => {
    expect(text()).toContain("Our own copy is deleted too");
    expect(text({ holdUntil: "2026-12-17T10:00:00.000Z" })).toContain("Our own copy is deleted too");
    expect(text({ holdUntil: "2027-12-18T10:00:00.000Z" })).toContain("until the hold ends");
  });

  it("speaks of identical photos only where the API removes them", () => {
    expect(text({ reason: "SPAM" })).not.toContain("identical");
    expect(text({ reason: "CHILD_SAFETY" })).toContain("identical");
  });

  it("says a photo shows again only if the report hid it from everyone", () => {
    const dismissal = (...args: Parameters<typeof sampleReport>) => verdicts(...args).at(-1)!.description;
    expect(dismissal()).toContain("shows again");
    expect(dismissal({ reason: "SPAM", escalationReasons: ["HIDE_THRESHOLD_REACHED"] })).toContain("shows again");
    expect(dismissal({ reason: "SPAM", escalationReasons: ["ORGANIZER_TIMEOUT"] })).toBe(
      "The photo stays in the event.",
    );
  });

  describe("a report about a member that keeps their profile picture", () => {
    const picture = { targetType: "MEMBER", photoId: null, memberHasAnotherPicture: false } as const;
    const gone = {
      ...picture,
      reportedUserId: null,
      memberHasAnotherPicture: null,
      evidence: { ...sampleReport().evidence!, quarantined: true },
    };
    const find = (value: string, changes: Parameters<typeof sampleReport>[0]) =>
      verdicts(changes).find((verdict) => verdict.value === value)!;
    const said = (value: string, changes: Parameters<typeof sampleReport>[0]) =>
      find(value, changes).consequences.join(" ");

    it.each([
      ["an intimate image, never the member", picture, ["Remove Picture", "Dismiss Report"]],
      ["nudity", { ...picture, reason: "NUDITY_OR_SEXUAL" }, ["Remove Picture", "Remove Member", "Dismiss Report"]],
      ["harassment", { ...picture, reason: "HARASSMENT" }, ["Remove Member", "Remove Picture", "Dismiss Report"]],
      [
        "nudity when they have a newer picture",
        { ...picture, reason: "NUDITY_OR_SEXUAL", memberHasAnotherPicture: true },
        ["Uphold Report", "Remove Member", "Dismiss Report"],
      ],
      [
        "child safety when they have a newer picture",
        { ...picture, reason: "CHILD_SAFETY", memberHasAnotherPicture: true },
        ["Remove Picture", "Remove Member", "Uphold Report", "Dismiss Report"],
      ],
      [
        "child safety",
        { ...picture, reason: "CHILD_SAFETY" },
        ["Remove Picture", "Remove Member", "Uphold Report", "Dismiss Report"],
      ],
      ["an intimate image when the event is gone", { ...picture, eventId: null }, ["Remove Picture", "Dismiss Report"]],
      ["an intimate image when the account is gone", gone, ["Uphold Report", "Dismiss Report"]],
      ["nudity when the account is gone", { ...gone, reason: "NUDITY_OR_SEXUAL" }, ["Uphold Report", "Dismiss Report"]],
      [
        "child safety when the account is gone",
        { ...gone, reason: "CHILD_SAFETY" },
        ["Remove Copies", "Uphold Report", "Dismiss Report"],
      ],
      [
        "harassment by a moderator whose account is gone",
        { ...gone, reason: "HARASSMENT", escalationReasons: ["TARGET_IS_MODERATOR"] },
        ["Uphold Report", "Dismiss Report"],
      ],
      ["intimate image with event and account gone", { ...gone, eventId: null }, ["Uphold Report", "Dismiss Report"]],
    ] as [string, Parameters<typeof sampleReport>[0], string[]][])(
      "offers what fits %s",
      (_name, changes, expected) => {
        expect(labels(changes)).toEqual(expected);
      },
    );

    it("says what goes with the picture, and asks for the username", () => {
      const everywhere = find("REMOVE_PHOTO", picture);
      expect(everywhere.consequences[0]).toContain("every identical photo, cover and profile picture on Everglow");
      expect(everywhere.consequences[0]).toContain("Our own copy is deleted too");
      expect(everywhere.finalWord).toBe("petra.lund");
      expect(everywhere.done).toBe("The reported picture of @petra.lund is removed.");
      const nudity = find("REMOVE_PHOTO", { ...picture, reason: "NUDITY_OR_SEXUAL" });
      expect(JSON.stringify(nudity)).not.toContain("identical");
      expect(nudity.finalWord).toBe("petra.lund");
      expect(said("REMOVE_PHOTO", picture)).toContain("They stay in their events.");
    });

    it.each([{}, { reason: "CHILD_SAFETY" }, { reason: "NUDITY_OR_SEXUAL" }] as const)(
      "says that the reported picture has left the profile when there is a newer one: %j",
      (changes) => {
        const newer = find("REMOVE_PHOTO", { ...picture, ...changes, memberHasAnotherPicture: true });
        const text = [newer.description, ...newer.consequences].join(" ");
        expect(text).toContain("is no longer on the profile of @petra.lund.");
        const isEverywhere = !("reason" in changes) || changes.reason === "CHILD_SAFETY";
        expect(newer.description).toContain("The reported picture is no longer on their profile.");
        // Every copy goes for these reasons, also one they set again.
        expect(text).toContain(
          `Their new profile picture stays${isEverywhere ? ", unless it is the same file" : ""}. Nobody has decided about it yet.`,
        );
        expect(text).not.toMatch(/deleted from the profile|Takes it off|see that the picture is gone|themselves/);
        expect(newer.done).toBe("The report on @petra.lund is upheld.");
        // Copies elsewhere are still deleted for good.
        expect(newer.finalWord).toBe(isEverywhere ? "petra.lund" : null);

        const current = said("REMOVE_PHOTO", { ...picture, ...changes });
        expect(current).toContain("is deleted from the profile of @petra.lund");
        expect(current).not.toContain("new profile picture");
      },
    );

    it("counts in every event, for the reports the API closes with it", () => {
      expect(said("REMOVE_PHOTO", picture)).toContain(
        "Other open reports of this picture for nudity or as an intimate image close as upheld too, in every event.",
      );
      expect(said("REMOVE_PHOTO", { ...picture, reason: "HARASSMENT" })).toContain(
        "Other open reports of this picture for nudity close as upheld too, in every event.",
      );
      expect(said("DISMISS", picture)).toContain(
        "and those of this picture as an intimate image in every event, close",
      );
      expect(said("DISMISS", { ...picture, reason: "NUDITY_OR_SEXUAL" })).toContain(
        "and those of this picture for nudity",
      );
      expect(said("DISMISS", { ...picture, reason: "HARASSMENT" })).not.toContain("in every event");
      expect(said("DISMISS", gone)).toContain("Other open reports of this picture as an intimate image in every event");
    });

    it("says that a loss can be in another event", () => {
      const photos = find("DISMISS", { ...picture, lossIfDismissed: { photos: 3, event: false } });
      expect(photos.consequences[0]).toContain("“Lake weekend” or another event where this picture was reported");
      const event = find("DISMISS", { ...picture, lossIfDismissed: { photos: 3, event: true } });
      expect(event.consequences[0]).toContain("“Lake weekend” or another event where this picture was reported");
      expect(event.finalWord).toBe("petra.lund");
      const harassment = { ...picture, reason: "HARASSMENT", lossIfDismissed: { photos: 3, event: true } } as const;
      expect(said("DISMISS", harassment)).not.toContain("another event");
    });

    it("says when a hidden picture shows again, whatever the decision", () => {
      const back = /everyone (sees it again|can see it then), unless another open report or a suspension hides it/i;
      const childSafety = { ...picture, reason: "CHILD_SAFETY" } as const;
      const newer = { memberHasAnotherPicture: true };
      expect(said("DISMISS", picture)).toMatch(back);
      expect(said("DISMISS", { ...picture, eventId: null })).toMatch(back);
      expect(said("UPHOLD", childSafety)).toMatch(back);
      expect(said("REMOVE_MEMBER", childSafety)).toMatch(back);
      expect(said("REMOVE_PHOTO", { ...picture, ...newer })).toMatch(back);
      expect(said("REMOVE_PHOTO", { ...childSafety, ...newer })).toMatch(back);
      // Nothing is left to show.
      expect(said("REMOVE_PHOTO", picture)).not.toMatch(back);
      expect(said("DISMISS", gone)).not.toMatch(back);
      expect(said("UPHOLD", { ...gone, reason: "CHILD_SAFETY" })).not.toMatch(back);
      // These hide nothing.
      for (const reason of ["NUDITY_OR_SEXUAL", "HARASSMENT"] as const) {
        for (const value of ["DISMISS", "REMOVE_MEMBER", "REMOVE_PHOTO"]) {
          expect(said(value, { ...picture, ...newer, reason })).not.toMatch(back);
        }
      }
      expect(said("UPHOLD", { ...childSafety, memberHasAnotherPicture: null })).not.toMatch(back);
    });

    it.each(["NON_CONSENSUAL_INTIMATE_IMAGE", "NUDITY_OR_SEXUAL", "HARASSMENT", "CHILD_SAFETY"] as const)(
      "says that dismissing a %s report leaves the ones on another picture open",
      (reason) => {
        expect(said("DISMISS", { ...picture, reason })).toContain(
          "when they had another profile picture, that report stays open",
        );
      },
    );

    it.each([
      ["NON_CONSENSUAL_INTIMATE_IMAGE", "as an intimate image"],
      ["NUDITY_OR_SEXUAL", "for nudity"],
    ] as const)(
      "says that dismissing a %s report closes only those of the picture once the account or the event is gone",
      (reason, why) => {
        for (const where of [gone, { ...picture, eventId: null }]) {
          const text = said("DISMISS", { ...where, reason });
          expect(text).toContain(
            `Other open reports of this picture ${why} in every event close as dismissed too. Every other report about them stays open.`,
          );
          expect(text).not.toContain("about them as a member in this event");
        }
      },
    );

    it.each(["HARASSMENT", "CHILD_SAFETY"] as const)(
      "says that dismissing a %s report closes no other once the account or the event is gone",
      (reason) => {
        for (const where of [gone, { ...picture, eventId: null }]) {
          expect(said("DISMISS", { ...where, reason })).toContain("Only this report closes.");
          expect(said("DISMISS", { ...where, reason })).not.toMatch(/Other open reports|If someone reported them/);
          const withLoss = said("DISMISS", { ...where, reason, lossIfDismissed: { photos: 3, event: false } });
          expect(withLoss).toContain("Only this report closes.");
        }
      },
    );

    it("says before the member is removed that the picture stays", () => {
      expect(said("REMOVE_MEMBER", { ...picture, reason: "HARASSMENT" })).toContain("Their profile picture stays");
      expect(said("REMOVE_MEMBER", { ...picture, reason: "HARASSMENT" })).toContain("choose Remove Picture instead");
      const newer = { ...picture, reason: "HARASSMENT", memberHasAnotherPicture: true } as const;
      expect(said("REMOVE_MEMBER", newer)).toContain("Their profile picture stays, and this report closes.");
      expect(said("REMOVE_MEMBER", newer)).not.toContain("Remove Picture");
      const none = { ...picture, reason: "HARASSMENT", memberHasAnotherPicture: null } as const;
      expect(said("REMOVE_MEMBER", none)).not.toContain("Their profile picture stays");
      expect(labels(none)).toEqual(["Remove Member", "Dismiss Report"]);
    });
  });
});
