import { describe, expect, it } from "vitest";
import { historyOf } from "@/features/reports/report-history";
import { sampleReport } from "@/testing/sample-report";

const titles = (...args: Parameters<typeof sampleReport>) =>
  historyOf(sampleReport(...args), "me").map(({ title }) => title);
const filed = (...args: Parameters<typeof sampleReport>) => historyOf(sampleReport(...args), "me")[0]!.description;

describe("historyOf", () => {
  it("tells what happened in the order it happened", () => {
    const closed = { status: "ACTIONED", closedReason: "PHOTO_REMOVED", closedByRole: "PLATFORM" } as const;
    expect(
      titles({ ...closed, resolvedAt: "2026-12-18T10:00:00.000Z", authorityReportedAt: "2026-12-19T10:00:00.000Z" }),
    ).toEqual(["Report Filed", "Reached the Platform Queue", "Closed: Upheld", "Reported to the Authorities"]);
  });

  it("leaves out what hasn't happened", () => {
    expect(titles({ escalatedAt: null })).toEqual(["Report Filed"]);
  });

  it.each([
    [{}, "Reason: intimate image. The photo was hidden from everyone at once."],
    [{ targetType: "EVENT" }, "Reason: intimate image. The cover was hidden from everyone at once."],
    [{ reason: "VIOLENCE" }, "Reason: violence. The photo was hidden at once from everyone but the organizers."],
    [{ reason: "SPAM" }, "Reason: spam. The photo was hidden from the person who filed it."],
    [{ reason: "CHILD_SAFETY", targetType: "MEMBER" }, "Reason: child safety."],
  ] as const)("says what %j hid", (changes, text) => {
    expect(filed(changes)).toBe(text);
  });
});
