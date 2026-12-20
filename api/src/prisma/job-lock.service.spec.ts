import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "generated/prisma/client";
import { runExclusively } from "./advisory-lock";
import { JobLockService } from "./job-lock.service";

jest.mock("./advisory-lock");
jest.mock("@prisma/adapter-pg");
jest.mock("generated/prisma/client");

describe("JobLockService", () => {
  const exclusively = jest.mocked(runExclusively);
  const url = "postgresql://jobs";
  const ownClient = { $disconnect: jest.fn() };
  let service: JobLockService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(PrismaClient).mockImplementation(() => ownClient as unknown as PrismaClient);
    service = new JobLockService({ getOrThrow: () => url } as unknown as ConfigService);
  });

  it("runs the work under the job's key and timeout, on a client of its own, and returns its result", async () => {
    const work = jest.fn();
    exclusively.mockResolvedValue({ ran: true, result: { hashed: 3 } });

    await expect(service.run("photos:job", 60_000, work)).resolves.toEqual({ hashed: 3 });

    expect(exclusively).toHaveBeenCalledWith(ownClient, "photos:job", 60_000, work);
    expect(PrismaPg).toHaveBeenCalledWith(
      expect.objectContaining({ connectionString: url, connectionTimeoutMillis: 8_000, query_timeout: 30_000 }),
    );
  });

  it("says the job ran elsewhere when another instance holds the lock", async () => {
    exclusively.mockResolvedValue({ ran: false });

    await expect(service.run("photos:job", 60_000, jest.fn())).resolves.toEqual({ ranElsewhere: true });
  });

  it("closes its connections with the app", async () => {
    await service.onApplicationShutdown();

    expect(ownClient.$disconnect).toHaveBeenCalledTimes(1);
  });
});
