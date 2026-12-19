import { Prisma } from "generated/prisma/client";
import {
  isForeignKeyViolation,
  isRecordNotFound,
  isRequiredRelationViolation,
  isSerializationFailure,
  isUniqueConstraintViolation,
} from "./prisma.errors";

describe("isSerializationFailure", () => {
  const knownRequestError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("Transaction failed", { code, clientVersion: "7.8.0" });

  // Wraps `leaf` in `depth` layers of cause, so the marker sits `depth` links down.
  const nest = (depth: number, leaf: unknown): unknown => {
    let current = leaf;
    for (let i = 0; i < depth; i++) current = new Error(`wrapper ${i}`, { cause: current });
    return current;
  };

  describe("recognises every shape the same failure arrives in", () => {
    it("matches the code Prisma maps a failed statement to", () => {
      expect(isSerializationFailure(knownRequestError("P2034"))).toBe(true);
    });

    it("matches a raw Postgres SQLSTATE on the error itself", () => {
      expect(isSerializationFailure(Object.assign(new Error("could not serialize access"), { code: "40001" }))).toBe(
        true,
      );
    });

    it("matches the driver adapter error rethrown unmapped when COMMIT fails", () => {
      const failure = Object.assign(new Error("TransactionWriteConflict"), {
        name: "DriverAdapterError",
        cause: {
          kind: "TransactionWriteConflict",
          originalCode: "40001",
          originalMessage: "could not serialize access due to read/write dependencies among transactions",
        },
      });

      expect(isSerializationFailure(failure)).toBe(true);
    });

    it("matches a SQLSTATE carried as originalCode without the adapter's kind", () => {
      expect(isSerializationFailure({ cause: { originalCode: "40001" } })).toBe(true);
    });
  });

  describe("leaves unrelated failures alone", () => {
    it.each([
      ["a unique constraint violation", knownRequestError("P2002")],
      ["a missing record", knownRequestError("P2025")],
      ["a plain error", new Error("connection reset")],
    ])("returns false for %s", (_label, error) => {
      expect(isSerializationFailure(error)).toBe(false);
    });

    it.each([
      ["null", null],
      ["undefined", undefined],
      ["a string", "40001"],
      ["a number", 40001],
    ])("returns false for %s rather than throwing", (_label, value) => {
      expect(isSerializationFailure(value)).toBe(false);
    });
  });

  describe("bounds how far it walks", () => {
    it("finds a failure at the deepest link it inspects", () => {
      expect(isSerializationFailure(nest(4, knownRequestError("P2034")))).toBe(true);
    });

    it("gives up on a failure buried past that depth", () => {
      expect(isSerializationFailure(nest(5, knownRequestError("P2034")))).toBe(false);
    });

    it("terminates on a cause chain that loops back on itself", () => {
      const outer: { cause?: unknown } = {};
      const inner = { cause: outer };
      outer.cause = inner;

      expect(isSerializationFailure(outer)).toBe(false);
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
