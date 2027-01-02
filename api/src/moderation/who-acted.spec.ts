import { bannedBy, resolvedBy } from "./who-acted";

describe("who acted", () => {
  const id = "11111111-1111-1111-1111-111111111111";

  it("names a staff member for the platform, and nobody else", () => {
    expect(resolvedBy({ id, role: "PLATFORM" })).toEqual({ closedByRole: "PLATFORM", resolvedByStaffId: id });
    expect(bannedBy({ id, role: "PLATFORM" })).toEqual({ bannedByStaffId: id });
  });

  it.each(["ORGANIZER", "SUBJECT"] as const)("names an app user for %s", (role) => {
    expect(resolvedBy({ id, role })).toEqual({ closedByRole: role, resolvedById: id });
    expect(bannedBy({ id, role })).toEqual({ bannedById: id });
  });
});
