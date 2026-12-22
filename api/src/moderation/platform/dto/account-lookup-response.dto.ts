import { ApiProperty } from "@nestjs/swagger";
import { STRING_LIMITS } from "src/common/constants/schema.constants";

/** What the platform sees of an account wherever it is looked up: never its email address or its sign-in id. */
export class AccountSummaryDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ type: String, nullable: true, description: "Null until the account is onboarded." })
  name: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: STRING_LIMITS.USERNAME,
    description: "Null until the account is onboarded.",
  })
  username: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: Date, nullable: true, description: "When the platform suspended it; null when it isn't." })
  suspendedAt: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: "When its deletion started; null when it isn't being deleted. The account is gone once it finishes.",
  })
  deletionStartedAt: Date | null;

  @ApiProperty({ description: "Events the account is in, in any role, closed ones included." })
  eventCount: number;
}

/** An account in the platform's list. */
export class AccountListItemDto extends AccountSummaryDto {
  @ApiProperty({ description: "Reports about the account or its photos, in either queue, OPEN and closed." })
  reportsReceivedCount: number;
}

export class AccountListResponseDto {
  @ApiProperty({ type: [AccountListItemDto] })
  items: AccountListItemDto[];

  @ApiProperty({ type: String, nullable: true, description: "Opaque cursor for the next page; null on the last." })
  nextCursor: string | null;
}
