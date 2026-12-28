import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PrismaService } from "src/prisma/prisma.service";
import { OrphanSourceRegistry } from "src/storage/orphan-source.registry";
import { EvidenceOrphanSource } from "./evidence-orphan-source";
import { buildEvidenceS3Key } from "./evidence.constants";

describe("EvidenceOrphanSource", () => {
  const reportId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const photoKey = "photos/u/e/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const referencedKey = buildEvidenceS3Key(reportId, photoKey);
  const abandonedKey = buildEvidenceS3Key("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", photoKey);

  let source: EvidenceOrphanSource;
  let prisma: DeepMockProxy<PrismaClient>;
  let registry: OrphanSourceRegistry;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    registry = new OrphanSourceRegistry();
    source = new EvidenceOrphanSource(prisma as unknown as PrismaService, registry);
  });

  it("registers itself with the orphan reconciler on module init, with a one-day minimum age", () => {
    source.onModuleInit();

    expect(registry.getAll()).toEqual([source]);
    expect(source.prefix).toBe("evidence/");
    expect(source.policy).toBe("never-deletes");
    expect(source.minObjectAgeMs).toBe(24 * 60 * 60 * 1000);
  });

  it("owns only evidence/{report id}/… keys, never photos/ or a malformed evidence key", () => {
    expect(source.isOwnedKey(referencedKey)).toBe(true);
    expect(source.isOwnedKey(photoKey)).toBe(false);
    expect(source.isOwnedKey(`photos/${reportId}/x`)).toBe(false);
    expect(source.isOwnedKey("evidence/not-a-report-id/photos/u/e/p")).toBe(false);
    expect(source.isOwnedKey(`evidence/${reportId}/`)).toBe(false);
    expect(source.isOwnedKey("evidence/README.txt")).toBe(false);
  });

  it("returns the keys a ReportEvidence row still points at, in one query", async () => {
    prisma.reportEvidence.findMany.mockResolvedValue([{ evidenceS3Key: referencedKey }] as never);

    await expect(source.findReferencedKeys([referencedKey, abandonedKey])).resolves.toEqual([referencedKey]);

    expect(prisma.reportEvidence.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith({
      where: { evidenceS3Key: { in: [referencedKey, abandonedKey] } },
      select: { evidenceS3Key: true },
    });
  });
});
