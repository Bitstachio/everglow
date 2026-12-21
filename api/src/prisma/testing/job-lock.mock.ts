import { JobLockService } from "../job-lock.service";

/** A job lock nobody else holds: it runs the work at once, without a database. */
export const buildJobLockMock = (): { run: jest.Mock } => ({
  run: jest.fn((...[, , work]: Parameters<JobLockService["run"]>) => work()),
});
