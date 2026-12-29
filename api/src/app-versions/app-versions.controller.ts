import { Controller, Get, Inject } from "@nestjs/common";
import type { ConfigType } from "@nestjs/config";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiWrappedResponse } from "src/common/swagger/api-wrapped-response.decorator";
import appVersionsConfig from "src/config/app-versions.config";
import { MinimumVersionsResponseDto } from "./dto/minimum-versions-response.dto";

@ApiTags("app")
@Controller("app")
export class AppVersionsController {
  constructor(@Inject(appVersionsConfig.KEY) private readonly config: ConfigType<typeof appVersionsConfig>) {}

  /** The app asks at every start and return, so it reads settings only: a sleeping database stays asleep. */
  @Get("minimum-versions")
  @ApiOperation({
    summary: "The oldest app versions that still work",
    description: "Public: the app asks before anyone is signed in.",
  })
  @ApiWrappedResponse(MinimumVersionsResponseDto, "The limit for each phone system, or null without one")
  getMinimumVersions(): MinimumVersionsResponseDto {
    return this.config;
  }
}
