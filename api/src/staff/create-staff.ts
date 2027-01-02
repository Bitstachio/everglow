import { PlatformRole, Prisma, Staff } from "generated/prisma/client";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { hasControlCharacters } from "src/common/validation/is-readable-text.decorator";
import { isUniqueConstraintViolation } from "src/prisma/prisma.errors";

/** The dashboard signs staff in with Google only, so any other Auth0 id could never come in. */
const GOOGLE_PROVIDER_SUB = /^google-oauth2\|\d+$/;

/** As someone typed it. */
export type NewStaffInput = { providerSub?: string; name?: string; role?: string };

export type NewStaff = Pick<Staff, "providerSub" | "name" | "role">;

const isPlatformRole = (role: string | undefined): role is PlatformRole =>
  Object.values<string | undefined>(PlatformRole).includes(role);

/** Throws, saying what is wrong, when this can't be a staff member. */
export const checkNewStaff = (input: NewStaffInput): NewStaff => {
  const providerSub = input.providerSub?.trim() ?? "";
  const name = input.name?.trim() ?? "";
  const { role } = input;

  if (!GOOGLE_PROVIDER_SUB.test(providerSub) || providerSub.length > STRING_LIMITS.STANDARD) {
    throw new Error(`The Auth0 id must be a Google one, like "google-oauth2|1234567890", not "${providerSub}".`);
  }
  if (!name || name.length > STRING_LIMITS.STANDARD || hasControlCharacters(name)) {
    throw new Error(`The name must be one line of 1 to ${STRING_LIMITS.STANDARD} characters.`);
  }
  if (!isPlatformRole(role)) {
    throw new Error(`The role must be ${Object.values(PlatformRole).join(" or ")}, not "${role ?? ""}".`);
  }

  return { providerSub, name, role };
};

/** The one way to add a staff member. It never changes one who is there already, disabled or not. */
export const createStaff = async (db: Prisma.TransactionClient, input: NewStaffInput): Promise<Staff> => {
  const data = checkNewStaff(input);
  try {
    return await db.staff.create({ data });
  } catch (error) {
    if (!isUniqueConstraintViolation(error)) throw error;
    throw new Error(`There is a staff member with the Auth0 id "${data.providerSub}" already.`, { cause: error });
  }
};
