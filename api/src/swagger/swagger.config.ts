import { INestApplication } from "@nestjs/common";
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from "@nestjs/swagger";
import { ApiErrorDto } from "src/common/errors/api-error.dto";
import { documentRateLimitResponses } from "src/common/rate-limit/rate-limit.swagger";

export const API_GLOBAL_PREFIX = "api/v2";
export const SWAGGER_PATH = "api/docs";

export const buildSwaggerConfig = () =>
  new DocumentBuilder()
    .setTitle("Everglow API")
    .setDescription("Photo-sharing platform for events — HTTP API contract (OpenAPI 3)")
    .setVersion("2.0")
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "JWT access token",
      },
      "access-token",
    )
    .build();

export const createOpenApiDocument = (app: INestApplication): OpenAPIObject =>
  documentRateLimitResponses(
    SwaggerModule.createDocument(app, buildSwaggerConfig(), {
      // Not referenced by any controller decorator; register so the schema is published.
      extraModels: [ApiErrorDto],
    }),
  );

/**
 * Swagger UI is for building against the API, not for running it, so it is
 * served only when a developer asks for it with `SWAGGER_ENABLED=true`. A
 * server that is missing its settings then shows nothing. Production (and
 * staging, which runs with NODE_ENV=production) never serves it, whatever the
 * switch says. The contract is `openapi/openapi.json` in the repository.
 */
export const servesSwagger = ({ NODE_ENV, SWAGGER_ENABLED }: NodeJS.ProcessEnv): boolean =>
  SWAGGER_ENABLED === "true" && NODE_ENV !== "production";

export const setupSwagger = (app: INestApplication): OpenAPIObject => {
  const document = createOpenApiDocument(app);
  SwaggerModule.setup(SWAGGER_PATH, app, document);
  return document;
};
