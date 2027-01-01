import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString } from "class-validator";
import { IsReadableLine } from "src/common/validation/is-readable-text.decorator";

export class AccountPictureQueryDto {
  @ApiProperty({ description: "`pictureVersion` of the account as the page showed it." })
  @IsString()
  @IsNotEmpty()
  @IsReadableLine()
  pictureVersion: string;
}
