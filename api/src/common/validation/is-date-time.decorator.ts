import { applyDecorators } from "@nestjs/common";
import { IsISO8601, IsRFC3339, ValidateBy } from "class-validator";

/** The database refuses a year after 9999, and a UTC offset can carry a date into one. */
const isComparable = (value: unknown): boolean => {
  const date = new Date(String(value));
  return !Number.isNaN(date.getTime()) && /^\d{4}-/.test(date.toISOString());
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
        defaultMessage: () => "$property must not be after the year 9999 in UTC",
      },
    }),
  );
