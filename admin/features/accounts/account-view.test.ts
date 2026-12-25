import { describe, expect, it } from "vitest";
import { readView, viewFilters, viewHref } from "@/features/accounts/account-view";

const read = (address: string) =>
  readView(Object.fromEntries(new URL(address, "https://example.com").searchParams.entries()));

describe("the address of a view", () => {
  it.each([
    ["/accounts", {}],
    ["/accounts?q=petra&status=suspended&page=2&after=abc%3D", { q: "petra", status: "SUSPENDED", cursor: "abc=" }],
  ])("%s asks the API for that, and leads back to itself", (address, filters) => {
    expect(viewFilters(read(address))).toEqual(filters);
    expect(viewHref(read(address))).toBe(address);
  });

  it("ignores what it doesn't know", () => {
    expect(read("/accounts?q=%20&status=gone")).toEqual(read("/accounts"));
  });

  it("doesn't ask for what no account can match", () => {
    expect(viewFilters(read(`/accounts?q=${"x".repeat(51)}`))).toBeNull();
  });
});
