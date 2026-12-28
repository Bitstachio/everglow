import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { Equals, IsNotEmpty, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { USERNAME_PATTERN } from "../users.constants";

type TransformArgs = { value: unknown };

/** A name is shown to other members, so one of only spaces is no name: trimmed, it fails IsNotEmpty. */
export const trimName = ({ value }: TransformArgs): unknown => (typeof value === "string" ? value.trim() : value);

/** Usernames are stored trimmed and lowercased, so checks and lookups see the stored form. */
export const trimLowercaseUsername = ({ value }: TransformArgs): unknown =>
  typeof value === "string" ? value.trim().toLowerCase() : value;

export class CreateUserDetailsDto {
  @ApiProperty({ example: "Jane Doe", maxLength: STRING_LIMITS.STANDARD })
  @Transform(trimName)
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  @MaxLength(STRING_LIMITS.STANDARD)
  name: string;

  @ApiProperty({
    example: "jane.doe",
    minLength: 3,
    maxLength: STRING_LIMITS.USERNAME,
    description: "Public handle. Trimmed and lowercased before validation.",
  })
  @Transform(trimLowercaseUsername)
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(STRING_LIMITS.USERNAME)
  @Matches(USERNAME_PATTERN, {
    message: "Username must use only lowercase letters, numbers, periods, or underscores",
  })
  username: string;

  // App Store guideline 1.2: nobody joins without agreeing to terms that
  // forbid objectionable content. See docs/moderation.md §10.
  @ApiProperty({
    type: Boolean,
    example: true,
    description:
      "The user accepted the terms of use, which forbid objectionable content and abusive behaviour. " +
      "Required, and only `true` is valid; the acceptance time is recorded as termsAcceptedAt.",
  })
  @Equals(true)
  acceptedTerms: true;
}
