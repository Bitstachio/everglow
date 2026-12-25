-- How each scheduled job did on each reporting day (api/docs/alerting.md, "Job
-- runs in the database"). Only a new, empty table: nothing existing is locked,
-- and an API from before this change ignores it.

-- CreateTable
CREATE TABLE "JobRunDay" (
    "job" VARCHAR(64) NOT NULL,
    "day" DATE NOT NULL,
    "runs" INTEGER NOT NULL,
    "failures" INTEGER NOT NULL,
    "lastStartedAt" TIMESTAMP(3),
    "lastSucceededAt" TIMESTAMP(3),
    "lastFailedAt" TIMESTAMP(3),
    "lastSwitchedOffAt" TIMESTAMP(3),
    "longestMs" INTEGER,

    CONSTRAINT "JobRunDay_pkey" PRIMARY KEY ("job","day")
);
