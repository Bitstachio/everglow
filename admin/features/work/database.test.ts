// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { inWorkTransaction, withWorkDatabase } from "@/features/work/database";

const variables = vi.hoisted(() => ({ WORK_DATABASE_URL: undefined as string | undefined }));
vi.mock("@/lib/env", () => ({ getEnv: () => variables }));

beforeEach(() => {
  delete (globalThis as { workDatabase?: unknown }).workDatabase;
});

describe("without a working database", () => {
  it("says the tracker isn't set up when there is no address", async () => {
    variables.WORK_DATABASE_URL = undefined;
    await expect(withWorkDatabase((db) => db.member.findMany())).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
  });

  it("says it can't be reached when nothing answers", async () => {
    variables.WORK_DATABASE_URL = "postgresql://work:s3cret@127.0.0.1:1/work";
    const read = withWorkDatabase((db) => db.member.findMany());
    await expect(read).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await expect(inWorkTransaction((tx) => tx.member.findMany())).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await expect(read).rejects.toSatisfy((error: Error) => !`${error.stack} ${error.cause}`.includes("s3cret"));
  });

  it("leaves other errors as they are", async () => {
    const bug = new Error("a bug");
    await expect(withWorkDatabase(() => Promise.reject(bug))).rejects.toBe(bug);
  });
});
