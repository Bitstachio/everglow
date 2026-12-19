import { GalleryClockRulesScheduler } from "src/events/gallery-clock-rules.scheduler";
import { GalleryOpenNotifyScheduler } from "src/events/gallery-open-notify.scheduler";
import { EvidenceScheduler } from "src/moderation/evidence/evidence.scheduler";
import { GalleryCloseScheduler } from "src/photos/gallery-close.scheduler";
import { GalleryClosingReminderScheduler } from "src/photos/gallery-closing-reminder.scheduler";
import { PhotoHashBackfillScheduler } from "src/photos/photo-hash-backfill.scheduler";
import { PhotoPendingCleanupScheduler } from "src/photos/photo-pending-cleanup.scheduler";
import { S3OrphanReconcilerScheduler } from "src/storage/s3-orphan-reconciler.scheduler";

/**
 * Every instance fires every cron. These jobs neither claim their rows nor
 * lock inside their service, so their scheduler must take the job lock.
 */
describe("scheduled jobs that run on one instance at a time", () => {
  const work = jest.fn();
  // Stands in for any job's service: whichever method the scheduler calls is the work.
  const service = new Proxy({}, { get: () => work }) as never;
  const config = { get: () => true } as never;
  const logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const lock = { run: jest.fn() };

  const jobs = [
    {
      key: "events:gallery-clock-rules",
      tick: () => new GalleryClockRulesScheduler(service, lock as never, logger as never).handleClockRules(),
    },
    {
      key: "events:gallery-open-notify",
      tick: () => new GalleryOpenNotifyScheduler(service, lock as never, logger as never).handleOpened(),
    },
    {
      key: "moderation:evidence-job",
      tick: () => new EvidenceScheduler(service, service, lock as never, config, logger as never).handleRun(),
    },
    {
      key: "photos:gallery-close",
      tick: () => new GalleryCloseScheduler(service, lock as never, config, logger as never).handleClose(),
    },
    {
      key: "photos:gallery-closing-reminder",
      tick: () => new GalleryClosingReminderScheduler(service, lock as never, logger as never).handleReminders(),
    },
    {
      key: "photos:hash-backfill",
      tick: () => new PhotoHashBackfillScheduler(service, lock as never, config, logger as never).handleRun(),
    },
    {
      key: "photos:pending-cleanup",
      tick: () => new PhotoPendingCleanupScheduler(service, lock as never, config, logger as never).handleCleanup(),
    },
    {
      key: "storage:orphan-reconcile",
      tick: () => new S3OrphanReconcilerScheduler(service, lock as never, config, logger as never).handleReconcile(),
    },
  ];

  beforeEach(() => jest.clearAllMocks());

  it.each(jobs)("$key does its work only under its own lock", async ({ key, tick }) => {
    lock.run.mockResolvedValue({ ranElsewhere: true });

    await tick();

    expect(lock.run).toHaveBeenCalledTimes(1);
    expect(lock.run).toHaveBeenCalledWith(key, expect.any(Number), expect.any(Function));
    // Held elsewhere: nothing runs here, and the heartbeat says so.
    expect(work).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ ranElsewhere: true }), expect.any(String));

    const [[, , locked]] = lock.run.mock.calls as [[string, number, () => Promise<unknown>]];
    await locked();
    expect(work).toHaveBeenCalled();
  });
});
