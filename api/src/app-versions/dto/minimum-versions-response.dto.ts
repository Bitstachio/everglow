import { ApiProperty } from "@nestjs/swagger";

export class MinimumVersionDto {
  @ApiProperty({ example: "1.2.0", description: "The oldest version that still works. An older one has to update." })
  minimumVersion: string;

  @ApiProperty({ format: "uri", description: "Where to get the new version" })
  storeUrl: string;
}

export class MinimumVersionsResponseDto {
  @ApiProperty({ nullable: true, type: MinimumVersionDto, description: "null: every version works" })
  ios: MinimumVersionDto | null;

  @ApiProperty({ nullable: true, type: MinimumVersionDto, description: "null: every version works" })
  android: MinimumVersionDto | null;
}
