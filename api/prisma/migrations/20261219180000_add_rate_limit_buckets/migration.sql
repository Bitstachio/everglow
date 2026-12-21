-- Counters for the rate limits that hold across every copy of the API.
-- UNLOGGED: a crash of the database empties it, which costs at most one minute
-- of counting, and a write does not wait for the disk.
CREATE UNLOGGED TABLE "RateLimitBucket" (
    "key" CHAR(64) NOT NULL,
    "hits" INTEGER NOT NULL,
    "resetsAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);
