import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChildSafetySteps } from "@/features/reports/report-guidance";
import { verdictsFor } from "@/features/reports/verdicts";
import { sampleReport } from "@/testing/sample-report";

afterEach(cleanup);

describe("ChildSafetySteps", () => {
  const member = { targetType: "MEMBER", photoId: null, reason: "CHILD_SAFETY" } as const;
  const kept = { ...sampleReport().evidence!, quarantined: true };

  it.each([
    [{ memberHasAnotherPicture: false }, ["Remove Picture", "Remove Member"]],
    [{ memberHasAnotherPicture: false, eventId: null }, ["Remove Picture", "Uphold Report"]],
    [{ reportedUserId: null, evidence: kept }, ["Remove Copies", "Uphold Report"]],
  ])("names the two decisions that the form offers: %j", (changes, [picture, person]) => {
    const report = sampleReport({ ...member, ...changes });
    render(<ChildSafetySteps report={report} />);

    expect(screen.getByText(new RegExp(`choose ${picture}\\..* choose ${person}\\.`))).toBeDefined();
    const offered = verdictsFor(report, Date.parse("2026-12-18T10:00:00.000Z")).map(({ label }) => label);
    expect(offered).toEqual(expect.arrayContaining([picture, person]));
  });

  it("speaks of the member alone when the report keeps no picture", () => {
    render(<ChildSafetySteps report={sampleReport(member)} />);

    expect(screen.getByText(/^Remove the member with all their photos/)).toBeDefined();
    expect(screen.queryByText(/profile picture/)).toBeNull();
  });
});
