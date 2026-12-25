import { describe, expect, it } from "vitest";
import { formatIssueKey, readIssueKey, requireIssueNumber } from "@/features/work/issue-key";

describe("issue keys", () => {
  it("are written with the team's prefix", () => {
    expect(formatIssueKey(412)).toBe("EV-412");
  });

  it.each(["EV-412", "ev-412", " EV-412 "])("are read from %j", (text) => {
    expect(readIssueKey(text)).toBe(412);
  });

  it.each(["", "412", "EV-", "EV-0", "EV-012", "EV-4.2", "EV-412x", "AB-412", "EV-9999999999", "EV-412 and more"])(
    "are not read from %j",
    (text) => {
      expect(readIssueKey(text)).toBeNull();
      expect(() => requireIssueNumber(text)).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
    },
  );
});
