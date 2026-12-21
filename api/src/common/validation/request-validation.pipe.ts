import { ArgumentMetadata, BadRequestException, Injectable, ValidationPipe } from "@nestjs/common";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";

/** The deepest body we take is a list of objects: body, `files`, a file. One level is left over. */
const MAX_BODY_DEPTH = 4;

/** Stops at the limit, so a body nested thousands deep costs no more than one that is just too deep. */
const isDeeperThan = (levels: number, value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false;
  return levels === 0 || Object.values(value).some((child) => isDeeperThan(levels - 1, child));
};

/**
 * The one set of rules every request goes through. A field has to arrive as
 * the type its DTO declares: nothing is converted quietly, so "false" is not
 * a yes and an object is not a title. Query values are always text; a DTO
 * that wants a number there says so with `@Type(() => Number)`.
 */
@Injectable()
export class RequestValidationPipe extends ValidationPipe {
  constructor() {
    super({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  }

  async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    if (metadata.type === "body") {
      // A list would be checked item by item and reach the handler as a list.
      if (Array.isArray(value)) {
        throw new BadRequestException(RESPONSE_TEMPLATES.INVALID_VALUE("body", "list", "an object"));
      }
      if (isDeeperThan(MAX_BODY_DEPTH, value)) {
        throw new BadRequestException(
          RESPONSE_TEMPLATES.INVALID_VALUE("body", "deeply nested", `at most ${MAX_BODY_DEPTH} levels deep`),
        );
      }
    }
    return super.transform(value, metadata);
  }
}
