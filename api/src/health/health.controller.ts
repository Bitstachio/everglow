import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { ApiOkResponse, ApiServiceUnavailableResponse } from "@nestjs/swagger";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { INTERNAL_ERROR_CODE } from "src/common/errors/http.errors";
import { DatabaseHealthService } from "./database-health.service";

@Controller("health")
export class HealthController {
  constructor(private readonly databaseHealth: DatabaseHealthService) {}

  /**
   * For an uptime check from outside. The host's own health check stays on
   * `GET /api/v2`: a restart doesn't bring a database back.
   */
  @Get("database")
  @ApiOkResponse({ description: "The database answers" })
  @ApiServiceUnavailableResponse({ description: "The database does not answer" })
  async getDatabaseHealth(): Promise<string> {
    if (await this.databaseHealth.isAnswering()) return "OK";

    // The generic code every other 503 without one of its own gets. Named here, so that the filter
    // doesn't log each check during an outage as an unhandled error; the service logs the outage once.
    throw new ServiceUnavailableException({
      code: INTERNAL_ERROR_CODE,
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
    });
  }
}
