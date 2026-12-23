import { Prisma } from "generated/prisma/client";
import {
  isForeignKeyViolation,
  isRecordNotFound,
  isRequiredRelationViolation,
  isTransactionTimeout,
  isUniqueConstraintViolation,
  isWriteConflict,
} from "./prisma.errors";

describe("isTransactionTimeout", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("Transaction API error", { code, clientVersion: "7.8.0" });

  // Wraps `leaf` in `depth` layers of cause, so the marker sits `depth` links down.
  const nest = (depth: number, leaf: unknown): unknown => {
    let current = leaf;
    for (let i = 0; i < depth; i++) current = new Error(`wrapper ${i}`, { cause: current });
    return current;
  };

  it("matches the code Prisma raises when a transaction can't start or end in time", () => {
    expect(isTransactionTimeout(knownRequestError("P2028"))).toBe(true);
  });

  it.each([
    ["a unique constraint violation", knownRequestError("P2002")],
    ["a plain error", new Error("connection reset")],
    ["null", null],
    ["undefined", undefined],
    ["a string", "P2028"],
    ["a number", 2028],
  ])("returns false for %s", (_label, error) => {
    expect(isTransactionTimeout(error)).toBe(false);
  });

  describe("bounds how far it walks", () => {
    it("finds a failure at the deepest link it inspects", () => {
      expect(isTransactionTimeout(nest(4, knownRequestError("P2028")))).toBe(true);
    });

    it("gives up on a failure buried past that depth", () => {
      expect(isTransactionTimeout(nest(5, knownRequestError("P2028")))).toBe(false);
    });

    it("terminates on a cause chain that loops back on itself", () => {
      const outer: { cause?: unknown } = {};
      const inner = { cause: outer };
      outer.cause = inner;

      expect(isTransactionTimeout(outer)).toBe(false);
    });
  });
});

describe("isRecordNotFound", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("An operation failed", { code, clientVersion: "7.8.0" });

  it("matches the code Prisma raises for a write against a missing row", () => {
    expect(isRecordNotFound(knownRequestError("P2025"))).toBe(true);
  });

  it("matches it through a wrapping cause chain", () => {
    expect(isRecordNotFound(new Error("update failed", { cause: knownRequestError("P2025") }))).toBe(true);
  });

  it.each([
    ["a serialization failure", knownRequestError("P2034")],
    ["a unique constraint violation", knownRequestError("P2002")],
    ["a plain error", new Error("connection reset")],
    ["null", null],
  ])("returns false for %s", (_label, error) => {
    expect(isRecordNotFound(error)).toBe(false);
  });
});

describe("isUniqueConstraintViolation", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code, clientVersion: "7.8.0" });

  it("matches the code Prisma raises for a unique / primary-key conflict", () => {
    expect(isUniqueConstraintViolation(knownRequestError("P2002"))).toBe(true);
  });

  it("matches it through a wrapping cause chain", () => {
    expect(isUniqueConstraintViolation(new Error("insert failed", { cause: knownRequestError("P2002") }))).toBe(true);
  });

  it.each([
    ["a serialization failure", knownRequestError("P2034")],
    ["a missing record", knownRequestError("P2025")],
    ["a plain error", new Error("connection reset")],
    ["null", null],
  ])("returns false for %s", (_label, error) => {
    expect(isUniqueConstraintViolation(error)).toBe(false);
  });
});

describe("isRequiredRelationViolation", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("The change would violate the required relation", {
      code,
      clientVersion: "7.8.0",
    });

  it("matches the code Prisma raises when a nested create meets an existing one-to-one child", () => {
    expect(isRequiredRelationViolation(knownRequestError("P2014"))).toBe(true);
  });

  it.each([
    ["a unique constraint violation", knownRequestError("P2002")],
    ["a missing record", knownRequestError("P2025")],
    ["a plain error", new Error("connection reset")],
    ["null", null],
  ])("returns false for %s", (_label, error) => {
    expect(isRequiredRelationViolation(error)).toBe(false);
  });
});

describe("isForeignKeyViolation", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", { code, clientVersion: "7.8.0" });

  it("matches the code Prisma raises when a write points at a missing row", () => {
    expect(isForeignKeyViolation(knownRequestError("P2003"))).toBe(true);
  });

  it.each([
    ["a unique constraint violation", knownRequestError("P2002")],
    ["a missing record", knownRequestError("P2025")],
    ["null", null],
  ])("returns false for %s", (_label, error) => {
    expect(isForeignKeyViolation(error)).toBe(false);
  });
});

describe("isWriteConflict", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("Write conflict or deadlock", { code, clientVersion: "7.8.0" });

  it("matches the code Prisma raises for a deadlock", () => {
    expect(isWriteConflict(knownRequestError("P2034"))).toBe(true);
  });

  const rawQueryError = (kind: string) =>
    new Prisma.PrismaClientKnownRequestError("Raw query failed", {
      code: "P2010",
      clientVersion: "7.8.0",
      meta: { driverAdapterError: Object.assign(new Error(kind), { cause: { kind } }) },
    });

  it("matches a deadlock in a raw query, and no other raw query that failed", () => {
    expect(isWriteConflict(rawQueryError("TransactionWriteConflict"))).toBe(true);
    expect(isWriteConflict(rawQueryError("TableDoesNotExist"))).toBe(false);
  });

  it.each([
    ["a transaction that ran out of time", knownRequestError("P2028")],
    ["a unique constraint violation", knownRequestError("P2002")],
    ["a plain error", new Error("connection reset")],
    ["null", null],
  ])("returns false for %s", (_label, error) => {
    expect(isWriteConflict(error)).toBe(false);
  });
});
