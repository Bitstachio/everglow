import { ValidateBy, ValidationOptions } from "class-validator";

/** Control characters other than a tab. Postgres can't store NUL, and none of the others can be read. */
const CONTROL_CHARACTER = /(?!\t)\p{Cc}/u;

/** The same, with line breaks allowed. */
const CONTROL_CHARACTER_IN_LINES = /(?![\t\n\r])\p{Cc}/u;

/** Left-to-right and right-to-left override: they turn the text around them on someone else's screen. */
const DIRECTION_OVERRIDE = /[\u202d\u202e]/u;

/**
 * Something a person can see: not a space, a combining mark or a formatting
 * character on its own, and not one of the letters that are drawn blank
 * (Hangul fillers, the empty Braille pattern).
 */
const VISIBLE_CHARACTER = /[^\p{Cc}\p{Cf}\p{Z}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u;

export const hasControlCharacters = (value: string): boolean => CONTROL_CHARACTER.test(value);

/**
 * For a name or title other people see in a list: one line, with something to
 * see in it. Joiners, emoji and right-to-left text are all fine.
 */
export const IsReadableLine = (options?: ValidationOptions): PropertyDecorator =>
  ValidateBy(
    {
      name: "isReadableLine",
      validator: {
        validate: (value: unknown) =>
          typeof value === "string" &&
          !hasControlCharacters(value) &&
          !DIRECTION_OVERRIDE.test(value) &&
          VISIBLE_CHARACTER.test(value),
        defaultMessage: () =>
          "$property must be one line of text with no control characters and something to see in it",
      },
    },
    options,
  );

/** For longer text: line breaks and tabs, but no other control characters. */
export const IsReadableText = (options?: ValidationOptions): PropertyDecorator =>
  ValidateBy(
    {
      name: "isReadableText",
      validator: {
        validate: (value: unknown) => typeof value === "string" && !CONTROL_CHARACTER_IN_LINES.test(value),
        defaultMessage: () => "$property must not contain control characters other than line breaks and tabs",
      },
    },
    options,
  );
