import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsInt, Min } from "class-validator";

/** What a decision on an event deletes for good soon after it, because nothing else keeps it. */
export class EventLossDto {
  @ApiProperty({ type: "integer", minimum: 0, description: "How many of its photos." })
  @IsInt()
  @Min(0)
  photos: number;

  @ApiProperty({ description: "Whether the event itself goes too, because nobody is in it any more." })
  @IsBoolean()
  event: boolean;
}
