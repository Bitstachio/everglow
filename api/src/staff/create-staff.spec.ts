import { PlatformRole, Prisma } from "generated/prisma/client";
import { checkNewStaff, createStaff } from "./create-staff";

const ALEX = { providerSub: "google-oauth2|1234567890", name: "Alex Smith", role: "ADMIN" };

const dbWith = (create: jest.Mock) => ({ staff: { create } }) as unknown as Prisma.TransactionClient;

describe("checkNewStaff", () => {
  it.each(Object.values(PlatformRole))("takes the role %s", (role) => {
    expect(checkNewStaff({ ...ALEX, role })).toEqual({ ...ALEX, role });
  });

  it("drops the spaces around what was typed", () => {
    expect(checkNewStaff({ ...ALEX, providerSub: ` ${ALEX.providerSub} `, name: " Alex Smith " })).toEqual(ALEX);
  });

  it.each([
    ["none", undefined],
    ["a password sign-in", "auth0|64f0c0ffee"],
    ["an Apple sign-in", "apple|001234.abcdef.0123"],
    ["an email address", "alex@example.com"],
    ["Google without an id", "google-oauth2|"],
    ["one too long to save", `google-oauth2|${"1".repeat(255)}`],
  ])("refuses an Auth0 id that is %s", (_, providerSub) => {
    expect(() => checkNewStaff({ ...ALEX, providerSub })).toThrow("must be a Google one");
  });

  it.each([
    ["missing", undefined],
    ["only spaces", "   "],
    ["more than one line", "Alex\nSmith"],
    ["too long to save", "a".repeat(256)],
  ])("refuses a name that is %s", (_, name) => {
    expect(() => checkNewStaff({ ...ALEX, name })).toThrow("The name must be one line");
  });

  it.each([undefined, "", "OWNER", "admin"])("refuses the role %p", (role) => {
    expect(() => checkNewStaff({ ...ALEX, role })).toThrow("The role must be MODERATOR or ADMIN");
  });
});

describe("createStaff", () => {
  it("saves nothing when the details are wrong", async () => {
    const create = jest.fn();

    await expect(createStaff(dbWith(create), { ...ALEX, role: "OWNER" })).rejects.toThrow("The role must be");
    expect(create).not.toHaveBeenCalled();
  });

  it("passes on a failure it can't explain", async () => {
    const failure = new Error("no connection");

    await expect(createStaff(dbWith(jest.fn().mockRejectedValue(failure)), ALEX)).rejects.toBe(failure);
  });
});
