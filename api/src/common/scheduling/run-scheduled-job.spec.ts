import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { JobRunObserver, observeJobRuns, runScheduledJob, ScheduledJob } from "./run-scheduled-job";

describe("runScheduledJob", () => {
  let logger: { info: jest.Mock; error: jest.Mock };
  let run: jest.Mock;

  const job = (overrides: Partial<ScheduledJob<object>> = {}): ScheduledJob<object> => ({
    name: "Pending photo cleanup",
    enabled: true,
    completedEvent: ALERT_EVENTS.PHOTO_PENDING_CLEANUP_RUN_COMPLETED,
    failedEvent: ALERT_EVENTS.PHOTO_PENDING_CLEANUP_RUN_FAILED,
    run,
    ...overrides,
  });

  const execute = (overrides?: Partial<ScheduledJob<object>>) =>
    runScheduledJob(logger as unknown as PinoLogger, job(overrides));

  beforeEach(() => {
    logger = { info: jest.fn(), error: jest.fn() };
    run = jest.fn().mockResolvedValue({ scanned: 0, deleted: 0, failed: 0 });
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([false, undefined])("skips the run and logs nothing when enabled is %s", async (enabled) => {
    await execute({ enabled });

    expect(run).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs one heartbeat with the result counts and the duration, even for an idle run", async () => {
    jest.spyOn(Date, "now").mockReturnValueOnce(1_000).mockReturnValueOnce(1_250);

    await execute();

    expect(run).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      { event: "photo.pending_cleanup.run_completed", durationMs: 250, scanned: 0, deleted: 0, failed: 0 },
      "Pending photo cleanup run completed",
    );
  });

  it("keeps its own fields when the result carries the same keys", async () => {
    run.mockResolvedValue({ event: "overridden", durationMs: -1 });

    await execute();

    expect(logger.info).toHaveBeenCalledWith(
      { event: "photo.pending_cleanup.run_completed", durationMs: expect.any(Number) as number },
      expect.any(String),
    );
  });

  it("logs one failure event with the error instead of the heartbeat, and does not throw", async () => {
    const error = new Error("db down");
    run.mockRejectedValue(error);
    jest.spyOn(Date, "now").mockReturnValueOnce(1_000).mockReturnValueOnce(1_040);

    await expect(execute()).resolves.toBeUndefined();

    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      { err: error, event: "photo.pending_cleanup.run_failed", durationMs: 40 },
      "Pending photo cleanup run failed",
    );
  });

  it("does not throw when the run throws synchronously", async () => {
    run.mockImplementation(() => {
      throw new Error("sync failure");
    });

    await expect(execute()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "photo.pending_cleanup.run_failed" }),
      expect.any(String),
    );
  });

  describe("with someone keeping track of the jobs", () => {
    const ended = jest.fn();
    const observer = { switchedOff: jest.fn(), started: jest.fn() };
    let stop: () => void;

    beforeEach(() => {
      jest.resetAllMocks();
      observer.started.mockReturnValue(ended);
      stop = observeJobRuns(observer as JobRunObserver);
      run.mockResolvedValue({ scanned: 0 });
      jest.spyOn(Date, "now").mockReturnValueOnce(1_000).mockReturnValueOnce(1_250);
    });

    afterEach(() => stop());

    it("names the job by its heartbeat event and tells when and how the run went", async () => {
      await execute();

      expect(observer.started).toHaveBeenCalledWith("photo.pending_cleanup", new Date(1_000));
      expect(ended.mock.calls).toEqual([["succeeded", 250]]);
    });

    it("tells a failed run and one that another instance did apart", async () => {
      run.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce({ ranElsewhere: true });

      await execute();
      await execute();

      expect(ended.mock.calls).toEqual([
        ["failed", 250],
        ["elsewhere", expect.any(Number)],
      ]);
    });

    it("tells that a job is switched off instead of saying nothing", async () => {
      await execute({ enabled: false });

      expect(observer.switchedOff).toHaveBeenCalledWith("photo.pending_cleanup");
      expect(observer.started).not.toHaveBeenCalled();
    });

    it.each([
      ["a start", () => observer.started.mockImplementation(fail)],
      ["an end", () => ended.mockImplementation(fail)],
    ])("logs the same single heartbeat when keeping track of %s fails", async (_, breakIt) => {
      breakIt();

      await execute();

      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.info.mock.calls).toEqual([
        [
          { event: "photo.pending_cleanup.run_completed", durationMs: 250, scanned: 0 },
          "Pending photo cleanup run completed",
        ],
      ]);
    });

    it("does not throw for a switched-off job when keeping track of it fails", async () => {
      observer.switchedOff.mockImplementation(fail);

      await expect(execute({ enabled: false })).resolves.toBeUndefined();
    });

    it("tells nobody any more once stopped", async () => {
      stop();

      await execute();

      expect(observer.started).not.toHaveBeenCalled();
    });
  });
});

const fail = () => {
  throw new Error("no record");
};
