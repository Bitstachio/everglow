import { describe, expect, it } from "vitest";
import { describeReports } from "@/features/accounts/describe-account";

describe("describeReports", () => {
  it("accounts for every report that wasn't upheld", () => {
    expect(describeReports({ total: 6, open: 1, upheld: 1, dismissed: 2 })).toBe(
      "1 still open. 2 dismissed. 2 closed without a verdict.",
    );
  });

  it("has nothing to add when there are none", () => {
    expect(describeReports({ total: 0, open: 0, upheld: 0, dismissed: 0 })).toBe("");
  });
});
