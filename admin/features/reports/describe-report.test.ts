import { describe, expect, it } from "vitest";
import {
  describeClosing,
  describeEscalations,
  describeOverdue,
  describeTarget,
  reasonTone,
} from "@/features/reports/describe-report";
import { sampleReport } from "@/testing/sample-report";

const ME = "00000000-0000-4000-8000-000000000001";
const { evidence } = sampleReport();

describe("describeTarget", () => {
  it.each([
    [sampleReport(), "Photo by @petra.lund"],
    [sampleReport({ targetType: "MEMBER" }), "Member @petra.lund"],
    [sampleReport({ targetType: "EVENT", reportedUserId: null }), "The event itself"],
    [
      sampleReport({ reportedUserId: null, evidence: { ...evidence!, subjectUsername: null } }),
      "Photo by a deleted account",
    ],
    [sampleReport({ evidence: { ...evidence!, subjectUsername: null } }), "Photo by an account with no username"],
    [sampleReport({ reportedUserId: null, evidence: null }), "Photo by a deleted account"],
  ])("names what was reported, case %#", (report, text) => {
    expect(describeTarget(report)).toBe(text);
  });
});

describe("describeEscalations", () => {
  it("says who still sees a reported profile picture, only when the report is sure to be about it", () => {
    const why = (reason: "INTIMATE_IMAGE" | "CHILD_SAFETY", targetType: "MEMBER" | "PHOTO" = "MEMBER") =>
      describeEscalations(sampleReport({ targetType, escalationReasons: [reason] })).join(" ");
    const hidden = "Their profile picture is hidden from everyone but them.";
    expect(why("INTIMATE_IMAGE")).toContain(hidden);
    expect(why("CHILD_SAFETY")).not.toContain("profile picture");
    expect(why("INTIMATE_IMAGE", "PHOTO")).not.toContain("profile picture");
  });

  it("puts the reason with a legal procedure first, and says what is hidden", () => {
    const report = sampleReport({ targetType: "EVENT", escalationReasons: ["TARGET_IS_EVENT", "INTIMATE_IMAGE"] });
    expect(describeEscalations(report)).toEqual([
      "Intimate image: only moderators handle these. The cover is hidden from everyone.",
      "It’s about the event itself, which its organizers can’t judge.",
    ]);
  });

  it("says once that the person organizes the event", () => {
    const escalationReasons = ["TARGET_IS_ORGANIZER" as const, "TARGET_IS_SOLE_ORGANIZER" as const];
    expect(describeEscalations(sampleReport({ escalationReasons }))).toEqual([
      "The person reported is the event’s only organizer and can’t judge it.",
    ]);
  });

  it("keeps the line about nudity and violence to those reasons", () => {
    const report = sampleReport({ escalationReasons: ["SEVERE_REASON", "CHILD_SAFETY"] });
    expect(describeEscalations(report)).toEqual([
      "Child safety: only moderators handle these. The photo is hidden from everyone.",
    ]);
  });

  it("says why a report about a moderator is still open", () => {
    const [text] = describeEscalations(sampleReport({ escalationReasons: ["TARGET_IS_MODERATOR"] }));
    expect(text).toContain("It’s about a moderator. It stayed open");
  });

  it.each([[["UNKNOWN" as const]], [[]]])("always says something, even for %j", (escalationReasons) => {
    expect(describeEscalations(sampleReport({ escalationReasons }))).toHaveLength(1);
  });
});

describe("describeClosing", () => {
  const closing = (changes: Parameters<typeof sampleReport>[0]) =>
    describeClosing(sampleReport({ closedByRole: "PLATFORM", resolvedById: "someone-else", ...changes }), ME);

  it.each([
    [{ closedReason: "PHOTO_REMOVED", resolvedById: ME }, "Photo removed by you."],
    [{ closedReason: "PHOTO_REMOVED", targetType: "EVENT" }, "Reported cover removed by a moderator."],
    [{ closedReason: "PHOTO_REMOVED", targetType: "MEMBER" }, "Reported picture removed by a moderator."],
    [{ closedReason: "MEMBER_REMOVED", closedByRole: "ORGANIZER" }, "Member removed from the event by an organizer."],
    [{ closedReason: "MEMBER_REMOVED" }, "Upheld by a moderator. The member was removed from the event."],
    [{ closedReason: "EVENT_SUSPENDED", resolvedById: ME }, "Upheld by you. The event was suspended."],
    [{ closedReason: "EVENT_DELETED" }, "Upheld by a moderator. The event was deleted."],
    [{ closedReason: "ACCOUNT_DELETED", resolvedById: ME }, "Upheld by you. The account was already deleted."],
    [{ closedReason: "ACCOUNT_DELETED", closedByRole: "SYSTEM" }, "The account was deleted before anyone decided."],
    [{ closedReason: "EVENT_DELETED", closedByRole: "SYSTEM" }, "The event was deleted before anyone decided."],
    [
      { closedReason: "PHOTO_DELETED", closedByRole: "SUBJECT" },
      "The person who added the photo deleted it before anyone decided.",
    ],
    [
      { closedReason: "REPLACED", closedByRole: "SYSTEM", resolvedById: null },
      "The person who filed it reported the same thing again for a more serious reason. That report replaced it.",
    ],
    [{ closedReason: null, closedByRole: null }, "Closed. The reason isn’t known."],
    [{ closedReason: "UNKNOWN" }, "Closed by a moderator. The reason isn’t known."],
  ] as const)("%j", (changes, text) => {
    expect(closing(changes)).toBe(text);
  });
});

describe("describeOverdue", () => {
  it.each([
    [{}, "Past Legal Limit"],
    [{ removalDueAt: null }, "Overdue"],
    [{ removalDueAt: null, queue: "ORGANIZERS" }, "Due to Move"],
  ] as const)("%j: %s", (changes, label) => {
    expect(describeOverdue(sampleReport(changes))).toBe(label);
  });
});

describe("reasonTone", () => {
  it("is red for the two reasons with a legal procedure, closed or not", () => {
    expect(reasonTone(sampleReport({ status: "ACTIONED" }))).toBe("red");
    expect(reasonTone(sampleReport({ reason: "CHILD_SAFETY" }))).toBe("red");
  });

  it("is amber while a report keeps its event under review", () => {
    const report = sampleReport({ reason: "OTHER", escalationReasons: ["EVENT_UNDER_REVIEW"] });
    expect(reasonTone(report)).toBe("amber");
    expect(reasonTone({ ...report, status: "DISMISSED" })).toBe("gray");
  });
});
