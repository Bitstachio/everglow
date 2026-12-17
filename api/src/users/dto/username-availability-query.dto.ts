import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { STRING_LIMITS } from "src/common/constants/schema.constants";
import { trimLowercaseUsername } from "./create-user-details.dto";

export class UsernameAvailabilityQueryDto {
  @ApiProperty({
    example: "jane.doe",
    maxLength: STRING_LIMITS.USERNAME,
    description: "Candidate username. Normalized (trim + lowercase) in the response.",
  })
  // Normalized before MaxLength, as onboarding does, so a padded valid name is not refused.
  @Transform(trimLowercaseUsername)
  @IsString()
  @IsNotEmpty()
  @MaxLength(STRING_LIMITS.USERNAME)
  username: string;

  @ApiPropertyOptional({
    example: "Jane Smith",
    maxLength: STRING_LIMITS.STANDARD,
    description: "The person's name. When the username is taken or reserved, suggestions are built from it too.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(STRING_LIMITS.STANDARD)
  name?: string;
}
