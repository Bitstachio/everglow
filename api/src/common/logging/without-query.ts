/** An error as pino writes it. */
type SerializedError = { type: string; message: string; stack?: string };

const isSerializedError = (value: unknown): value is SerializedError =>
  typeof value === "object" && value !== null && "type" in value && "message" in value;

/**
 * Prisma prints a query it refuses into the error's message, values and all:
 * names, titles, whatever was being saved. This keeps which call it was and
 * what was wrong with it, and drops the query in between. Takes the error as
 * pino has serialized it, and leaves every other error as it is.
 */
export const withoutQuery = (err: unknown): unknown => {
  if (!isSerializedError(err) || err.type !== "PrismaClientValidationError") return err;

  // "Invalid `prisma.user.update()` invocation:", the query, then the reason,
  // with an empty line between them. Line breaks inside a value are escaped.
  const parts = err.message.trim().split("\n\n");
  const message = [...new Set([parts[0], parts[parts.length - 1]])].join(" ");
  const frames = (err.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));

  return { type: err.type, message, stack: [`${err.type}: ${message}`, ...frames].join("\n") };
};
