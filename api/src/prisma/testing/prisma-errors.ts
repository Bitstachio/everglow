import { Prisma } from "generated/prisma/client";

/**
 * The errors Prisma raises when a request loses a race to another one, built
 * as the real class so `instanceof` checks and the predicates in
 * `prisma.errors.ts` see what production sees. For unit tests that mock the
 * client: make a write reject with one of these.
 */
const knownRequestError = (code: string, message: string): Prisma.PrismaClientKnownRequestError =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: Prisma.prismaVersion.client });

/** P2002: the insert hit a unique constraint, because a concurrent request wrote the same row first. */
export const uniqueViolation = (): Prisma.PrismaClientKnownRequestError =>
  knownRequestError("P2002", "Unique constraint failed");

/** P2025: the update or delete found no row, because a concurrent request removed it first. */
export const recordNotFound = (): Prisma.PrismaClientKnownRequestError =>
  knownRequestError("P2025", "No record was found for an update or delete");
