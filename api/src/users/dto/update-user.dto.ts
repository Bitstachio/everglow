import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsNotEmpty, IsString, Matches, MaxLength, MinLength, ValidateIf } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";
import { USERNAME_PATTERN } from "../users.constants";
import { trimName, trimLowercaseUsername } from "./create-user-details.dto";

/**
 * Skips a field's checks only when the field is left out. Unlike IsOptional,
 * null still runs them and fails, so a name or username can change but can't
 * be removed.
 */
const IsOmittable = () => ValidateIf((_object, value) => value !== undefined);

/** The onboarding fields, each optional: send only what changes. */
export class UpdateUserDto {
  @ApiPropertyOptional({ example: "Jane Doe", maxLength: STRING_LIMITS.STANDARD })
  @Transform(trimName)
  @IsOmittable()
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  @MaxLength(STRING_LIMITS.STANDARD)
  name?: string;

  @ApiPropertyOptional({
    example: "jane.doe",
    minLength: 3,
    maxLength: STRING_LIMITS.USERNAME,
    description: "Public handle. Trimmed and lowercased before validation.",
  })
  @Transform(trimLowercaseUsername)
  @IsOmittable()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(STRING_LIMITS.USERNAME)
  @Matches(USERNAME_PATTERN, {
    message: "Username must use only lowercase letters, numbers, periods, or underscores",
  })
  username?: string;
}
