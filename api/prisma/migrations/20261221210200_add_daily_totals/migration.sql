-- One row of totals per day, and the days a closed gallery's photos were added
-- on (docs/usage-numbers.md). Both tables start empty, and no past day is
-- filled in. The foreign key locks "GallerySummary" for an instant, which only
-- the hourly close job and event deletes write.
CREATE TABLE "GalleryPhotoDay" (
    "galleryId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "photos" INTEGER NOT NULL,

    CONSTRAINT "GalleryPhotoDay_pkey" PRIMARY KEY ("galleryId","day")
);

-- CreateTable
CREATE TABLE "DailyTotals" (
    "day" DATE NOT NULL,
    "newAccounts" INTEGER NOT NULL,
    "newEvents" INTEGER NOT NULL,
    "joins" INTEGER NOT NULL,
    "photosAdded" INTEGER NOT NULL,
    "galleriesOpened" INTEGER NOT NULL,
    "galleriesClosed" INTEGER NOT NULL,
    "reportsFiled" INTEGER NOT NULL,
    "reportsClosed" INTEGER NOT NULL,
    "accounts" INTEGER,
    "suspendedAccounts" INTEGER,
    "upcomingEvents" INTEGER,
    "openEvents" INTEGER,
    "closedEvents" INTEGER,
    "suspendedEvents" INTEGER,
    "photos" INTEGER,
    "photoBytes" BIGINT,
    "openReports" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyTotals_pkey" PRIMARY KEY ("day"),
    -- How things stood is measured as a whole or not at all.
    CONSTRAINT "DailyTotals_measured_together" CHECK (
        num_nulls("accounts", "suspendedAccounts", "upcomingEvents", "openEvents", "closedEvents",
                  "suspendedEvents", "photos", "photoBytes", "openReports") IN (0, 9)
    )
);

-- CreateIndex
CREATE INDEX "GalleryPhotoDay_day_idx" ON "GalleryPhotoDay"("day");

-- AddForeignKey
ALTER TABLE "GalleryPhotoDay" ADD CONSTRAINT "GalleryPhotoDay_galleryId_fkey" FOREIGN KEY ("galleryId") REFERENCES "GallerySummary"("id") ON DELETE CASCADE ON UPDATE CASCADE;
