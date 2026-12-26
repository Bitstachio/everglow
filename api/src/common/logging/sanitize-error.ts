import { ManagementError, ManagementTimeoutError } from "auth0";

/** An error as pino writes it. */
type SerializedError = { type: string; message: string; stack?: string; raw?: unknown };

const isSerializedError = (value: unknown): value is SerializedError =>
  typeof value === "object" && value !== null && "type" in value && "message" in value;

export const sanitizeError = (err: unknown): unknown => {
  if (!isSerializedError(err)) return err;

  const frames = (err.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));

  // The SDK embeds the body in message/stack; pino also appends cause text.
  // Its raw error lets us keep diagnostics without copying either payload.
  if (err.raw instanceof ManagementError || err.raw instanceof ManagementTimeoutError) {
    const original = err.raw;
    if (original instanceof ManagementTimeoutError || original.statusCode === undefined) {
      const cause = original.cause as { name?: string; code?: unknown; cause?: { code?: unknown } } | undefined;
      const code = cause?.cause?.code ?? cause?.code;
      const timeout =
        original instanceof ManagementTimeoutError || original.cause === "timeout" || cause?.name === "TimeoutError";
      const message = timeout ? "timeout" : typeof code === "string" ? code : "network error";
      return { type: err.type, message, stack: [`${err.type}: ${message}`, ...frames].join("\n") };
    }
    const body =
      typeof original.body === "object" && original.body !== null
        ? (original.body as Record<string, unknown>)
        : undefined;
    const message = typeof body?.message === "string" ? body.message : `Status code: ${original.statusCode}`;
    return {
      type: err.type,
      statusCode: original.statusCode,
      message,
      stack: [`${err.type}: ${message}`, ...frames].join("\n"),
      ...(typeof body?.error === "string" && { error: body.error }),
      ...(typeof body?.errorCode === "string" && { errorCode: body.errorCode }),
    };
  }

  if (err.type !== "PrismaClientValidationError") return err;

  // Prisma prints a query it refuses into the message, values and all: names,
  // titles, whatever was being saved. Keep the call and the reason, and drop
  // the query in between.
  // "Invalid `prisma.user.update()` invocation:", the query, then the reason,
  // with an empty line between them. Line breaks inside a value are escaped.
  const parts = err.message.trim().split("\n\n");
  const message = [...new Set([parts[0], parts[parts.length - 1]])].join(" ");

  return { type: err.type, message, stack: [`${err.type}: ${message}`, ...frames].join("\n") };
};
