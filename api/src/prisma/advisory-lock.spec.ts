import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { runExclusively } from "./advisory-lock";

describe("runExclusively", () => {
  let prisma: DeepMockProxy<PrismaClient>;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => Promise<unknown>) => fn(prisma)) as never);
  });

  it("runs the work under a transaction-scoped try-lock on the key, with the timeout given", async () => {
    prisma.$queryRaw.mockResolvedValue([{ locked: true }] as never);
    const work = jest.fn().mockResolvedValue("done");

    await expect(runExclusively(prisma, "job:key", 60_000, work)).resolves.toEqual({ ran: true, result: "done" });

    const [strings, key] = prisma.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
    expect(strings.join("?")).toContain("pg_try_advisory_xact_lock(hashtextextended(?, 0))");
    expect(key).toBe("job:key");
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ timeout: 60_000 }),
    );
  });

  it("skips the work when another instance holds the lock", async () => {
    prisma.$queryRaw.mockResolvedValue([{ locked: false }] as never);
    const work = jest.fn();

    await expect(runExclusively(prisma, "job:key", 60_000, work)).resolves.toEqual({ ran: false });
    expect(work).not.toHaveBeenCalled();
  });

  it("uses the holding transaction every minute while the work runs, so an idle limit can't drop the lock", async () => {
    jest.useFakeTimers();
    try {
      prisma.$queryRaw.mockResolvedValue([{ locked: true }] as never);
      const statements = () =>
        prisma.$queryRaw.mock.calls.map(([sql]) => (sql as unknown as TemplateStringsArray).join("?").trim());
      let finish: (result: string) => void = () => undefined;
      const run = runExclusively(prisma, "job:key", 3_600_000, () => new Promise<string>((done) => (finish = done)));

      await jest.advanceTimersByTimeAsync(10 * 60_000);
      expect(statements().slice(1)).toEqual(Array(10).fill("SELECT 1"));

      finish("done");
      await expect(run).resolves.toEqual({ ran: true, result: "done" });
      await jest.advanceTimersByTimeAsync(10 * 60_000);
      expect(statements()).toHaveLength(11);
    } finally {
      jest.useRealTimers();
    }
  });

  it("finishes the work when a keep-alive fails, and leaves the lost lock for the commit to report", async () => {
    jest.useFakeTimers();
    try {
      prisma.$queryRaw.mockResolvedValueOnce([{ locked: true }] as never).mockRejectedValue(new Error("gone"));
      const work = () => new Promise<string>((done) => setTimeout(() => done("done"), 150_000));
      const run = runExclusively(prisma, "job:key", 3_600_000, work);

      await jest.advanceTimersByTimeAsync(150_000);

      await expect(run).resolves.toEqual({ ran: true, result: "done" });
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it("lets the work's error through, which releases the lock with the transaction", async () => {
    prisma.$queryRaw.mockResolvedValue([{ locked: true }] as never);

    await expect(runExclusively(prisma, "job:key", 60_000, () => Promise.reject(new Error("boom")))).rejects.toThrow(
      "boom",
    );
  });
});
