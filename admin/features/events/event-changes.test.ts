import { describe, expect, it } from "vitest";
import { coverRemovalOf, restorationOf, reviewEndOf, suspensionOf, titleEditOf } from "@/features/events/event-changes";
import { sampleOpenEvent } from "@/testing/sample-event";

const says = ({ consequences }: { consequences: string[] }) => consequences.join(" ");
const review = "2026-12-20T15:00:00.000Z";
const [annika] = sampleOpenEvent().organizers;

const now = Date.parse("2026-12-21T12:00:00.000Z");
const later = "2026-12-28T04:59:59.999Z";
/** The hourly job has closed the gallery and left its photos, as it does during a review or a suspension. */
const closed = {
  galleryState: "CLOSED",
  galleryClosesAt: "2026-12-21T04:59:59.999Z",
  galleryClosedAt: "2026-12-21T05:30:00.000Z",
} as const;
const noPhotos = { members: 14, storageBytes: "0" };
const lost = (photos: number, event = false) => ({ photos, event });

describe("suspensionOf", () => {
  it("says how many people it affects, that the photos are kept, and what a restore gives back", () => {
    const text = says(suspensionOf(sampleOpenEvent()));
    expect(text).toContain("the 28 people in it");
    expect(text).toContain("still closes on Dec 25, 2026, but its photos are kept for as long as it is suspended");
    expect(text).toContain("gives the gallery back the days it lost, rounded up to whole days");
  });

  it("names the review too, and what ending only that does", () => {
    const text = says(suspensionOf(sampleOpenEvent({ underReviewAt: review })));
    expect(text).toContain("the suspension and the review both keep its photos");
    expect(text).toContain("If only the review ends, the suspension still keeps them.");
    expect(text).toContain("Restoring it gives the gallery back the days it lost");
  });

  it("promises no days for a gallery that has closed", () => {
    const text = says(suspensionOf(sampleOpenEvent(closed)));
    expect(text).toContain("doesn’t open the gallery again");
    expect(text).not.toContain("days it lost");
    expect(says(suspensionOf(sampleOpenEvent({ ...closed, usage: noPhotos })))).not.toContain("gallery");
  });

  it("speaks of no closing for a gallery that never closes", () => {
    expect(says(suspensionOf(sampleOpenEvent({ galleryClosesAt: null })))).not.toContain("gallery");
  });
});

describe("restorationOf", () => {
  const restoration = (changes: Parameters<typeof sampleOpenEvent>[0]) =>
    restorationOf(sampleOpenEvent({ suspendedAt: review, ...changes }), now);

  it("says the new closing date of an open gallery", () => {
    const change = restoration({ galleryClosesAtOnceRestored: later });
    expect(says(change)).toContain("Its photos, cover and description are back for the 28 people in it.");
    expect(says(change)).toContain("Restored now, it closes on Dec 27, 2026 instead of Dec 25, 2026.");
    expect(change).toMatchObject({ warnings: [], finalWord: null });
  });

  it("says that a gallery that closed meanwhile opens again, without a warning", () => {
    for (const underReviewAt of [null, review]) {
      const change = restoration({ ...closed, underReviewAt, galleryClosesAtOnceRestored: later });
      expect(says(change)).toContain("Its photos, cover and description are back");
      expect(says(change)).toContain("it opens again and closes on Dec 27, 2026 instead of Dec 20, 2026.");
      expect(change).toMatchObject({ warnings: [], finalWord: null });
      expect(says(change).includes("Its review ends too, unless a report about the event stays open.")).toBe(
        underReviewAt !== null,
      );
    }
    const emptied = restoration({ ...closed, galleryClosesAtOnceRestored: later, usage: noPhotos });
    expect(says(emptied)).toContain("It has no photos any more.");
  });

  it("says that nothing changes for a gallery that hasn't opened, and nothing of one that never closes", () => {
    const { galleryClosesAt } = sampleOpenEvent();
    const upcoming = restoration({ galleryState: "UPCOMING", galleryClosesAtOnceRestored: galleryClosesAt });
    expect(says(upcoming)).toContain("Its gallery closes on Dec 25, 2026, as planned.");
    expect(says(restoration({ galleryClosesAt: null }))).not.toContain("gallery");
  });

  it("says how many photos go and asks for the title when the gallery stays closed", () => {
    const stays = { ...closed, galleryClosesAtOnceRestored: closed.galleryClosesAt, lossIfRestored: lost(1204) };
    const change = restoration(stays);
    expect(change.warnings).toMatchObject([
      {
        tone: "red",
        text: "Restoring the event ends what still keeps 1,204 photos. They are deleted for good within an hour.",
      },
    ]);
    expect(change.finalWord).toBe("Lake weekend");
    expect(says(change)).toContain("Its photos aren’t. Its gallery closed on Dec 20, 2026, before the suspension.");
    expect(says(restoration({ ...stays, deactivatedAt: review }))).toContain("because an organizer ended it early");
    expect(restoration({ ...stays, lossIfRestored: lost(1) }).warnings![0]!.text).toContain("1 photo. It is deleted");
    // Open reports can keep all of them, and then nothing is lost.
    expect(restoration({ ...stays, lossIfRestored: lost(0) })).toMatchObject({ warnings: [], finalWord: null });
  });

  it("warns when nobody can run the event", () => {
    expect(restoration({}).warnings).toEqual([]);
    for (const organizers of [[], [{ ...annika!, suspendedAt: review }]]) {
      expect(restoration({ organizers }).warnings).toMatchObject([{ title: "No Organizer" }]);
    }
  });
});

describe("reviewEndOf", () => {
  it("says how many photos only the review keeps, and asks for the title", () => {
    const reviewed = { ...closed, underReviewAt: review };
    const change = reviewEndOf(sampleOpenEvent({ ...reviewed, lossIfReviewEnds: lost(12) }));
    expect(change.warnings).toMatchObject([
      { tone: "red", text: expect.stringContaining("Ending the review ends what still keeps 12 photos.") },
    ]);
    expect(change.finalWord).toBe("Lake weekend");
    // What a restore would cost is another number.
    expect(reviewEndOf(sampleOpenEvent({ ...reviewed, lossIfRestored: lost(12) }))).toMatchObject({
      warnings: [],
      finalWord: null,
    });
  });

  it("promises joining only while the gallery isn't closed", () => {
    expect(says(reviewEndOf(sampleOpenEvent({ ...closed, underReviewAt: review })))).toContain(
      "people still can’t join it or add photos",
    );
    expect(says(reviewEndOf(sampleOpenEvent({ underReviewAt: review })))).toContain("People can join it again");
  });
});

describe("coverRemovalOf", () => {
  it("always asks for a word, and points to the report when there is one", () => {
    expect(coverRemovalOf(sampleOpenEvent())).toMatchObject({ warnings: [], finalWord: "Lake weekend" });
    expect(coverRemovalOf(sampleOpenEvent({ title: "🎉" })).finalWord).toBe("Remove Cover");
    expect(coverRemovalOf(sampleOpenEvent({ openReports: { organizers: 0, platform: 1 } })).warnings).toMatchObject([
      { title: "Check Its Reports" },
    ]);
  });
});

describe("an event that everyone has left", () => {
  const empty = (changes: Parameters<typeof sampleOpenEvent>[0] = {}) =>
    sampleOpenEvent({ usage: { members: 0, storageBytes: "2576980378" }, organizers: [], ...changes });
  const reported = { openReports: { organizers: 0, platform: 1 } };
  const said = ({ warnings = [], consequences }: ReturnType<typeof reviewEndOf>) =>
    [...warnings.map(({ text }) => text), ...consequences].join(" ");

  it("is deleted once its review ends, unless an open report keeps it", () => {
    const change = reviewEndOf(empty({ underReviewAt: review, lossIfReviewEnds: lost(214, true) }));
    expect(change.warnings).toMatchObject([{ tone: "red", title: "The Event Is Deleted" }]);
    expect(said(change)).toContain(
      "only the review keeps it. Without it a daily job deletes the event with its 214 photos, if nobody has joined by then.",
    );
    expect(change.finalWord).toBe("Lake weekend");

    const kept = reviewEndOf(empty({ underReviewAt: review, ...reported }));
    expect(kept.warnings).toMatchObject([
      { title: "Nobody Is in It", text: expect.stringMatching(/^Open reports still/) },
    ]);
    expect(kept.finalWord).toBeNull();
  });

  it("loses the photos of a closed gallery first when a report keeps the event itself", () => {
    const reviewed = { ...closed, underReviewAt: review };
    const change = reviewEndOf(empty({ ...reviewed, ...reported, lossIfReviewEnds: lost(213) }));
    expect(change.warnings!.map(({ title }) => title)).toEqual(["Photos Are Deleted", "Nobody Is in It"]);
    expect(change.finalWord).toBe("Lake weekend");
    // Without a report the event goes with all of them, so saying it once is enough.
    expect(reviewEndOf(empty({ ...reviewed, lossIfReviewEnds: lost(214, true) })).warnings).toHaveLength(1);
  });

  it("is deleted after a restore when nothing else keeps it", () => {
    const suspended = { suspendedAt: review, galleryClosesAtOnceRestored: later };
    const change = restorationOf(empty({ ...suspended, underReviewAt: review, lossIfRestored: lost(214, true) }), now);
    expect(change.warnings).toMatchObject([{ tone: "red", title: "The Event Is Deleted" }]);
    expect(said(change)).toContain(
      "Restoring it ends what still keeps it, and a daily job then deletes the event with its 214 photos, if nobody has joined by then.",
    );
    expect(change.finalWord).toBe("Lake weekend");
    expect(said(change)).not.toMatch(/are back for|gets back|No Organizer/);

    const stays = { ...closed, suspendedAt: review, galleryClosesAtOnceRestored: closed.galleryClosesAt };
    const kept = restorationOf(empty({ ...stays, ...reported, lossIfRestored: lost(213) }), now);
    expect(kept.warnings!.map(({ title }) => title)).toEqual(["Photos Are Deleted", "Nobody Is in It"]);
    expect(said(kept)).toContain("nobody can join it");
  });

  it("asks for no word when the restore isn't what deletes it", () => {
    const suspended = { suspendedAt: review, galleryClosesAtOnceRestored: later };
    const goesAnyway = restorationOf(empty(suspended), now);
    expect(said(goesAnyway)).toContain(
      "deletes the event with all its photos once no open report keeps it, whether you restore it or not",
    );
    const kept = restorationOf(empty({ ...suspended, ...reported }), now);
    expect(said(kept)).toContain("Open reports still keep it.");
    for (const { finalWord } of [goesAnyway, kept]) expect(finalWord).toBeNull();
  });

  it("is deleted after a suspension that closes the last reports that kept it", () => {
    const change = suspensionOf(empty({ ...reported, lossIfSuspended: lost(214, true) }));
    expect(change.warnings).toMatchObject([{ tone: "red", title: "The Event Is Deleted" }]);
    expect(said(change)).toContain(
      "Suspending it closes them, and a daily job then deletes the event with its 214 photos.",
    );
    expect(said(change)).toContain(
      "You can restore the event here until it is deleted, but that alone doesn’t keep it.",
    );
    expect(change.finalWord).toBe("Lake weekend");

    for (const changes of [{}, reported, { underReviewAt: review }]) {
      const kept = suspensionOf(empty(changes));
      expect(said(kept)).toContain("A suspension doesn’t keep it.");
      expect(kept.finalWord).toBeNull();
    }
    expect(said(change)).not.toMatch(/photos are kept|both keep|days it lost/);
  });

  it("speaks of photos only when it has any, and never of 0 people", () => {
    const bare = empty({ suspendedAt: review, underReviewAt: review, usage: { members: 0, storageBytes: "0" } });
    for (const change of [suspensionOf(bare), restorationOf(bare, now), reviewEndOf(bare)]) {
      expect(said(change)).toContain("deletes the event");
      expect(said(change)).not.toContain("all its photos");
    }
    for (const change of [titleEditOf(bare), coverRemovalOf(bare)]) expect(said(change)).toContain("everyone in it");
  });
});
