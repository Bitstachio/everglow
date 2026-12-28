import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { ALERT_EVENTS } from "src/common/logging/alert-events.constants";
import { S3ObjectSummary, S3Service } from "src/sdk/aws/s3/s3.service";
import { OrphanPolicy, OrphanSource, OrphanSourceRegistry } from "./orphan-source.registry";
import {
  ORPHAN_RECONCILER_ALWAYS_ALLOWED,
  ORPHAN_RECONCILER_ALWAYS_ALLOWED_OF_HALF,
  ORPHAN_RECONCILER_KEPT_SAMPLE_SIZE,
  ORPHAN_RECONCILER_STOP_OFF_PERCENT,
} from "./storage.constants";

export interface S3OrphanReconcileResult {
  /** Objects listed under the registered prefixes. */
  scanned: number;
  /** Listed objects left alone without a lookup: unrecognised key shape, or newer than the minimum age. */
  skipped: number;
  /** The rest, looked up in the database, that no row references. */
  orphaned: number;
  /** Orphans left on purpose: of a kind that has too many or is never deleted, or all of them when the run stopped. */
  kept: number;
  /** Orphans deleted from S3. */
  deleted: number;
  /** Orphans whose S3 delete threw; they are retried on the next run. */
  failed: number;
  /** True when so many looked orphaned that the database is the likelier mistake: nothing was deleted. */
  stopped: boolean;
  /** False when more orphans were to be deleted than one run may, or the run was stopped. */
  completed: boolean;
}

/** One kind of file, over all its prefixes. */
interface Kind {
  name: string;
  policy: OrphanPolicy;
  /** Files looked up in the database. */
  checked: number;
  orphaned: number;
  /** The first of its orphans, as many as one run may delete. */
  batch: Orphan[];
}

interface Orphan {
  source: OrphanSource;
  object: S3ObjectSummary;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Deletes S3 objects that no database row references, one registered prefix
 * (`OrphanSource`) at a time.
 *
 * Starts from S3 on purpose: the database is the source of truth, so a row can
 * disappear (delete, cascade, replaced image) or never appear (an upload that
 * was never confirmed) while its object stays in the bucket, billed for
 * nothing. The reconciler knows no feature: each source says which keys under
 * its prefix are its own and which of them are still referenced, and anything
 * a source does not recognise is never touched.
 *
 * Everything is counted before anything is deleted: next to an empty database,
 * or one restored to an older copy, good files look orphaned (judge).
 */
@Injectable()
export class S3OrphanReconcilerService {
  constructor(
    private readonly registry: OrphanSourceRegistry,
    private readonly s3Service: S3Service,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async reconcileOrphanedObjects(): Promise<S3OrphanReconcileResult> {
    const batchSize = this.configService.getOrThrow<number>("storage.orphanReconcilerBatchSize");
    const minObjectAgeHours = this.configService.getOrThrow<number>("storage.orphanReconcilerMinObjectAgeHours");
    const maxSharePercent = this.configService.getOrThrow<number>("storage.orphanReconcilerMaxSharePercent");
    const result: S3OrphanReconcileResult = {
      scanned: 0,
      skipped: 0,
      orphaned: 0,
      kept: 0,
      deleted: 0,
      failed: 0,
      stopped: false,
      completed: false,
    };

    const kinds = new Map<string, Kind>();
    for (const source of this.registry.getAll()) {
      const kind = kinds.get(source.kind) ?? {
        name: source.kind,
        policy: source.policy,
        checked: 0,
        orphaned: 0,
        batch: [],
      };
      kinds.set(source.kind, kind);
      await this.findOrphans(source, minObjectAgeHours * HOUR_MS, batchSize, result, kind);
    }

    const { stopped, suspects, deletable } = this.judge([...kinds.values()], maxSharePercent);
    const toDelete = deletable.reduce((sum, { orphaned }) => sum + orphaned, 0);
    result.stopped = stopped;
    result.kept = result.orphaned - toDelete;
    this.reportKept([...kinds.values()], suspects, result, maxSharePercent);

    // The cap is shared by all kinds: it bounds what one run may delete from
    // the bucket, not what it may delete per feature.
    const batch = deletable.flatMap((kind) => kind.batch).slice(0, batchSize);
    for (const { source, object } of batch) await this.deleteOrphan(source, object, result);
    result.completed = !stopped && toDelete === batch.length;

    this.logger.info(
      { event: "storage.orphan_reconcile.completed", ...result, minObjectAgeHours, maxSharePercent, audit: true },
      "Orphaned S3 object reconcile finished",
    );
    return result;
  }

  /**
   * Which kinds of file may lose their orphans. Deletes remove their own files,
   * so few are ever left over: where there are many, the database is more
   * likely wrong than the bucket. Each kind is judged by itself, since a
   * thousand good photos say nothing about the covers. When not one file in the
   * bucket has a row, the database is empty and nothing goes, however few files
   * there are.
   */
  private judge(kinds: Kind[], maxSharePercent: number): { stopped: boolean; suspects: Kind[]; deletable: Kind[] } {
    const withOrphans = kinds.filter(({ orphaned }) => orphaned > 0);
    const isStopOff = maxSharePercent >= ORPHAN_RECONCILER_STOP_OFF_PERCENT;
    const isEmptyDatabase =
      !isStopOff && withOrphans.length > 0 && kinds.every(({ checked, orphaned }) => checked === orphaned);
    if (isEmptyDatabase) return { stopped: true, suspects: withOrphans, deletable: [] };

    const candidates = withOrphans.filter(({ policy }) => policy !== "never-deletes");
    const suspects = isStopOff ? [] : candidates.filter((kind) => this.hasTooMany(kind, maxSharePercent));
    const stopped = suspects.some(({ policy }) => policy === "stops-run");
    return { stopped, suspects, deletable: stopped ? [] : candidates.filter((kind) => !suspects.includes(kind)) };
  }

  private hasTooMany({ checked, orphaned }: Kind, maxSharePercent: number): boolean {
    return (
      (orphaned >= checked / 2 && orphaned > ORPHAN_RECONCILER_ALWAYS_ALLOWED_OF_HALF) ||
      orphaned > Math.max(ORPHAN_RECONCILER_ALWAYS_ALLOWED, (checked * maxSharePercent) / 100)
    );
  }

  /** At most two lines a run: the kinds with too many orphans, and those that only a person may delete. */
  private reportKept(kinds: Kind[], suspects: Kind[], result: S3OrphanReconcileResult, maxSharePercent: number): void {
    const namesOf = (some: Kind[]) => some.map(({ name }) => name).join(", ");

    if (suspects.length > 0) {
      this.logger.error(
        {
          event: ALERT_EVENTS.S3_ORPHAN_RECONCILE_STOPPED,
          kind: namesOf(suspects),
          kinds: Object.fromEntries(kinds.map(({ name, checked, orphaned }) => [name, { checked, orphaned }])),
          ...result,
          maxSharePercent,
        },
        result.stopped
          ? "Too many S3 objects look orphaned; deleting none of them"
          : "Too many S3 objects of one kind look orphaned; keeping that kind",
      );
    }

    const forPeople = kinds.filter(({ policy, orphaned }) => policy === "never-deletes" && orphaned > 0);
    if (forPeople.length > 0) {
      this.logger.warn(
        {
          event: ALERT_EVENTS.S3_ORPHAN_RECONCILE_KEPT,
          kind: namesOf(forPeople),
          orphaned: forPeople.reduce((sum, { orphaned }) => sum + orphaned, 0),
          keys: forPeople
            .flatMap(({ batch }) => batch.map(({ object }) => object.key))
            .slice(0, ORPHAN_RECONCILER_KEPT_SAMPLE_SIZE),
        },
        "S3 objects that are never deleted by a job look orphaned; someone has to look",
      );
    }
  }

  /** Walks one prefix end to end, counts its orphans and keeps the first `batchSize` of its kind. */
  private async findOrphans(
    source: OrphanSource,
    minObjectAgeMs: number,
    batchSize: number,
    result: S3OrphanReconcileResult,
    kind: Kind,
  ): Promise<void> {
    const cutoff = new Date(Date.now() - Math.max(minObjectAgeMs, source.minObjectAgeMs ?? 0));

    let continuationToken: string | undefined;
    do {
      const page = await this.s3Service.listObjects(source.prefix, continuationToken);
      result.scanned += page.objects.length;

      const candidates = page.objects.filter((object) => this.isCandidate(source, object, cutoff));
      result.skipped += page.objects.length - candidates.length;
      kind.checked += candidates.length;

      const orphans = await this.withoutReference(source, candidates);
      result.orphaned += orphans.length;
      kind.orphaned += orphans.length;
      kind.batch.push(...orphans.slice(0, batchSize - kind.batch.length).map((object) => ({ source, object })));

      continuationToken = page.nextContinuationToken;
    } while (continuationToken);
  }

  // Keys outside the source's layout are never ours to delete. An object
  // without a timestamp is treated as brand new for the same reason: when in
  // doubt, keep.
  private isCandidate(source: OrphanSource, object: S3ObjectSummary, cutoff: Date): boolean {
    return source.isOwnedKey(object.key) && object.lastModified !== undefined && object.lastModified <= cutoff;
  }

  // One lookup per S3 page instead of one per key.
  private async withoutReference(source: OrphanSource, candidates: S3ObjectSummary[]): Promise<S3ObjectSummary[]> {
    if (candidates.length === 0) return [];

    const referenced = new Set(await source.findReferencedKeys(candidates.map((object) => object.key)));

    return candidates.filter((object) => !referenced.has(object.key));
  }

  private async deleteOrphan(
    source: OrphanSource,
    object: S3ObjectSummary,
    result: S3OrphanReconcileResult,
  ): Promise<void> {
    try {
      await this.s3Service.deleteObject(object.key);
      result.deleted += 1;
      this.logger.info(
        {
          event: "storage.orphan_reconcile.deleted",
          prefix: source.prefix,
          key: object.key,
          sizeBytes: object.sizeBytes,
          lastModified: object.lastModified,
          audit: true,
        },
        "Deleted orphaned object from S3",
      );
    } catch (error) {
      result.failed += 1;
      this.logger.error(
        {
          err: error as Error,
          event: "storage.orphan_reconcile.delete_failed",
          prefix: source.prefix,
          key: object.key,
        },
        "Failed to delete orphaned object from S3",
      );
    }
  }
}
