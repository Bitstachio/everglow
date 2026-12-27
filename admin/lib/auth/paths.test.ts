import { describe, expect, it } from "vitest";
import { safeReturnTo, signInUrl } from "@/lib/auth/paths";

describe("safeReturnTo", () => {
  it.each(["/", "/reports", "/reports?status=open&page=2"])("keeps %s, a page of this site", (value) => {
    expect(safeReturnTo(value)).toBe(value);
  });

  it.each([
    "https://example.com",
    "//example.com",
    "/\\example.com",
    "\\\\example.com",
    "/\t/example.com",
    "/..//example.com",
    "/.//example.com",
    "javascript:alert(1)",
    "reports",
    "",
    undefined,
    ["/reports", "https://example.com"],
  ])("refuses %j", (value) => {
    expect(safeReturnTo(value)).toBe("/");
  });

  it.each(["/auth/logout", "/auth/login?returnTo=/auth/login", "/sign-in", "/no-access", "/x/../auth/logout"])(
    "refuses %s, which would sign out again or loop",
    (value) => {
      expect(safeReturnTo(value)).toBe("/");
    },
  );
});

describe("signInUrl", () => {
  it("carries the page to go back to, checked", () => {
    expect(signInUrl({ returnTo: "/reports?page=2" })).toBe("/sign-in?returnTo=%2Freports%3Fpage%3D2");
    expect(signInUrl({ returnTo: "//example.com" })).toBe("/sign-in");
    expect(signInUrl({ notice: "ended" })).toBe("/sign-in?notice=ended");
  });
});
