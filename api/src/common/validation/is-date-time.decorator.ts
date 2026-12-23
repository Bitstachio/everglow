import { applyDecorators } from "@nestjs/common";
import { IsISO8601, IsRFC3339, ValidateBy } from "class-validator";

/** The database can only compare with the years 1 to 9999, and a UTC offset can carry a date out of them. */
const isComparable = (value: unknown): boolean => {
  const date = new Date(String(value));
  return !Number.isNaN(date.getTime()) && /^(?!0000)\d{4}-/.test(date.toISOString());
};

/**
 * A full date-time (no week, ordinal or date-only forms) on a real calendar
 * day: new Date() parses anything that passes, and 2026-02-30 does not.
 */
export const IsDateTime = (): PropertyDecorator =>
  applyDecorators(
    IsRFC3339(),
    IsISO8601({ strict: true }),
    ValidateBy({
      name: "isComparableDateTime",
      validator: {
        validate: isComparable,
        defaultMessage: () => "$property must be between the years 1 and 9999 in UTC",
      },
    }),
  );
