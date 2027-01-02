import { PhotoStatus, Prisma, PrismaClient, ReportStatus } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { deleteUploadsInTransaction } from "./photo-deletion";

describe("deleteUploadsInTransaction", () => {
  const eventId = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
  const userId = "22222222-2222-2222-2222-222222222222";
  const closedById = "11111111-1111-1111-1111-111111111111";
  const uploaded = [
    { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", s3Key: "photos/a", sizeBytes: 1_500_000 },
    { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", s3Key: "photos/b", sizeBytes: 2_500_000 },
  ];
  const ids = uploaded.map((photo) => photo.id);
  let prisma: DeepMockProxy<PrismaClient>;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    prisma.photo.findMany.mockResolvedValue(uploaded as never);
    prisma.photo.deleteMany.mockResolvedValue({ count: uploaded.length });
    prisma.report.updateMany.mockResolvedValue({ count: 1 });
    // One minor report on the first photo, with the organizers.
    prisma.report.findMany.mockResolvedValue([
      {
        id: "r-1",
        photoId: uploaded[0].id,
        queue: "ORGANIZERS",
        reason: "SPAM",
        reporterId: null,
        reportedUserId: userId,
      },
    ] as never);
  });

  it("deletes all of the user's photos in the event, closing their OPEN reports first", async () => {
    await expect(
      deleteUploadsInTransaction(prisma, { eventId, userId, closedBy: { id: closedById, role: "SUBJECT" } }),
    ).resolves.toEqual({
      photoKeys: ["photos/a", "photos/b"],
      photosDeleted: 2,
      bytesFreed: 4_000_000n,
      reportsClosed: 1,
      reportsEscalated: [],
    });

    expect(prisma.photo.findMany).toHaveBeenCalledWith({
      where: { eventId, addedById: userId, id: { notIn: [] } },
      select: { id: true, s3Key: true, sizeBytes: true },
    });
    expect(prisma.report.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["r-1"] }, status: "OPEN" },
        data: expect.objectContaining({
          status: "TARGET_GONE",
          closedByRole: "SUBJECT",
          resolvedById: closedById,
        }) as unknown,
      }),
    );
    expect(prisma.report.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.photo.deleteMany.mock.invocationCallOrder[0],
    );
    expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ids } } });
  });

  it("does nothing when there is nothing to delete", async () => {
    prisma.photo.findMany.mockResolvedValue([]);

    await expect(
      deleteUploadsInTransaction(prisma, { eventId, userId, closedBy: { id: closedById, role: "SUBJECT" } }),
    ).resolves.toEqual({
      photoKeys: [],
      photosDeleted: 0,
      bytesFreed: 0n,
      reportsClosed: 0,
      reportsEscalated: [],
    });
    expect(prisma.report.updateMany).not.toHaveBeenCalled();
    expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
  });

  describe("against photo and report tables that evaluate the where clause", () => {
    interface FakePhoto {
      id: string;
      eventId: string;
      addedById: string;
      status: PhotoStatus;
      s3Key: string;
      sizeBytes: number;
    }
    interface FakeReport {
      id: string;
      photoId: string;
      status: ReportStatus;
    }

    const photo = (id: string, status: PhotoStatus, sizeBytes: number): FakePhoto => ({
      id,
      eventId,
      addedById: userId,
      status,
      s3Key: `photos/${id}`,
      sizeBytes,
    });
    const readyId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const pendingId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const excludedId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

    let photos: FakePhoto[];
    let reports: FakeReport[];

    const matchesPhoto = (row: FakePhoto, where: Prisma.PhotoWhereInput): boolean =>
      Object.entries(where).every(([field, filter]) => {
        switch (field) {
          case "eventId":
            return row.eventId === filter;
          case "addedById":
            return row.addedById === filter;
          case "status":
            return row.status === filter;
          case "id": {
            const { in: within, notIn } = filter as { in?: string[]; notIn?: string[] };
            return (within === undefined || within.includes(row.id)) && !(notIn ?? []).includes(row.id);
          }
          default:
            throw new Error(`fake photo table: unsupported filter ${field}`);
        }
      });

    beforeEach(() => {
      reports = [];
      prisma.photo.findMany.mockImplementation((({ where }: { where: Prisma.PhotoWhereInput }) =>
        Promise.resolve(
          photos
            .filter((row) => matchesPhoto(row, where))
            .map(({ id, s3Key, sizeBytes }) => ({ id, s3Key, sizeBytes })),
        )) as never);
      prisma.photo.deleteMany.mockImplementation((({ where }: { where: Prisma.PhotoWhereInput }) => {
        const before = photos.length;
        photos = photos.filter((row) => !matchesPhoto(row, where));
        return Promise.resolve({ count: before - photos.length });
      }) as never);
      prisma.report.findMany.mockImplementation((({ where }: { where: { photoId: { in: string[] } } }) =>
        Promise.resolve(
          reports
            .filter((report) => where.photoId.in.includes(report.photoId) && report.status === ReportStatus.OPEN)
            .map((report) => ({
              ...report,
              queue: "ORGANIZERS",
              reason: "SPAM",
              reporterId: null,
              reportedUserId: userId,
            })),
        )) as never);
    });

    it("leaves the excluded photos, and their reports, alone", async () => {
      photos = [photo(readyId, PhotoStatus.READY, 1_000), photo(excludedId, PhotoStatus.READY, 4_000)];
      reports = [
        { id: "r-kept-photo", photoId: excludedId, status: ReportStatus.OPEN },
        { id: "r-deleted-photo", photoId: readyId, status: ReportStatus.OPEN },
      ];

      await expect(
        deleteUploadsInTransaction(prisma, {
          eventId,
          userId,
          closedBy: { id: closedById, role: "SUBJECT" },
          excludePhotoIds: [excludedId],
        }),
      ).resolves.toEqual({
        photoKeys: [`photos/${readyId}`],
        photosDeleted: 1,
        bytesFreed: 1_000n,
        reportsClosed: 1,
        reportsEscalated: [],
      });

      expect(photos.map((row) => row.id)).toEqual([excludedId]);
      expect(prisma.report.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ["r-deleted-photo"] }, status: "OPEN" } }),
      );
    });

    it("deletes PENDING slots and READY photos of the user alike", async () => {
      photos = [photo(readyId, PhotoStatus.READY, 1_000), photo(pendingId, PhotoStatus.PENDING, 2_000)];

      await expect(
        deleteUploadsInTransaction(prisma, { eventId, userId, closedBy: { id: closedById, role: "SUBJECT" } }),
      ).resolves.toEqual({
        photoKeys: [`photos/${readyId}`, `photos/${pendingId}`],
        photosDeleted: 2,
        // A slot's reserved bytes count against the gallery just like a confirmed photo's.
        bytesFreed: 3_000n,
        reportsClosed: 0,
        reportsEscalated: [],
      });

      expect(photos).toEqual([]);
    });
  });
});
