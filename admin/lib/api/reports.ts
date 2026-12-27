import "server-only";
import { z } from "zod";
import { apiGet, apiSend } from "@/lib/api/client";
import type {
  PlatformModerationControllerGetReportData as GetReport,
  PlatformModerationControllerListReportsData as ListReports,
  PlatformModerationControllerRecordAuthorityReportData as RecordAuthorityReport,
  PlatformModerationControllerReleaseHoldData as ReleaseHold,
  PlatformModerationControllerResolveReportData as ResolveReport,
  PlatformModerationControllerSetHoldData as SetHold,
} from "@/lib/api/generated";
import {
  zPlatformReportListItemDto,
  zPlatformReportListResponseDto,
  zPlatformReportResponseDto,
  zReportAboutCallerDto,
  zReportActorRole,
  zReportClosedReason,
  zReportEscalation,
  zReportHoldReason,
  zReportQueue,
  zReportStatus,
} from "@/lib/api/generated/zod.gen";
import { orUnknown } from "@/lib/api/or-unknown";
import { apiPath } from "@/lib/api/path";

/** These only explain, so a word that is new here changes nothing about what a moderator may decide. */
const explanations = {
  escalationReasons: z.array(orUnknown(zReportEscalation)),
  closedReason: orUnknown(zReportClosedReason).nullable(),
  closedByRole: orUnknown(zReportActorRole).nullable(),
  holdReason: orUnknown(zReportHoldReason).nullable(),
};

/** Undefined means that it couldn't be read, which is never the same as null. */
const orUnread = <T extends z.ZodType>(known: T) => known.optional().catch(undefined);

/**
 * What is left of a report when the rest can't be read, because Everglow is newer than this dashboard, or older: enough
 * to find it in time, and nothing to decide it by. Only its ID is a must.
 */
const partialReportSchema = zPlatformReportListItemDto.pick({ id: true }).extend({
  isPartial: z.literal(true).default(true),
  eventId: orUnread(zPlatformReportListItemDto.shape.eventId),
  eventTitle: orUnread(zPlatformReportListItemDto.shape.eventTitle),
  status: orUnknown(zReportStatus).catch("UNKNOWN"),
  queue: orUnknown(zReportQueue).catch("UNKNOWN"),
  createdAt: orUnread(zPlatformReportListItemDto.shape.createdAt),
  dueAt: orUnread(zPlatformReportListItemDto.shape.dueAt),
  removalDueAt: orUnread(zPlatformReportListItemDto.shape.removalDueAt),
  resolvedAt: orUnread(zPlatformReportListItemDto.shape.resolvedAt),
});

export type PartialReport = z.infer<typeof partialReportSchema>;

/** Reads each report by itself. Refusing one would shut the whole queue, legal deadlines included. */
const orPartial = <T extends z.ZodType>(schema: T) =>
  z.unknown().transform((sent, context): z.infer<T> | PartialReport => {
    const report = schema.safeParse(sent);
    if (report.success) return report.data;

    const partial = partialReportSchema.safeParse(sent);
    if (!partial.success) {
      context.addIssue({ code: "custom", message: "Not a report" });
      return z.NEVER;
    }
    // Only the names of the fields, never what is in them.
    const fields = [...new Set(report.error.issues.map(({ path }) => String(path[0])))];
    console.error(`Everglow sent a report that this dashboard can't read all of: ${fields.join(", ")}`);
    return partial.data;
  });

const listItemSchema = zPlatformReportListItemDto.extend(explanations);
// Everglow drops this older name for lossIfDismissed.photos one day. A report must still open then.
const reportSchema = zPlatformReportResponseDto.omit({ photosDeletedIfDismissed: true }).extend(explanations);
// Nobody opens a report about themselves, so this older field is always true. Everglow may drop it one day.
const aboutCallerSchema = zReportAboutCallerDto.omit({ waitsForAnotherModerator: true });
const reportPageSchema = zPlatformReportListResponseDto.extend({
  items: z.array(orPartial(listItemSchema)),
  aboutCaller: z.array(aboutCallerSchema.extend({ status: orUnknown(zReportStatus) })),
});

export type Report = z.infer<typeof reportSchema>;
export type ReportPage = z.infer<typeof reportPageSchema>;
export type ReportListItem = z.infer<typeof listItemSchema>;
export type ReportAboutCaller = ReportPage["aboutCaller"][number];
export type ReportFilters = NonNullable<ListReports["query"]>;

export const isPartial = (report: ReportListItem | Report | PartialReport): report is PartialReport =>
  "isPartial" in report;

/** One page of the reports. The API logs which ones it showed to whom. */
export const listReports = (query: ReportFilters): Promise<ReportPage> =>
  apiGet(apiPath<ListReports>({ url: "/api/v2/admin/reports", query }), reportPageSchema);

/** One report. Every call is logged as this person opening it, so call it once per page view and never ahead of one. */
export const getReport = (reportId: string): Promise<Report | PartialReport> =>
  apiGet(apiPath<GetReport>({ url: "/api/v2/admin/reports/{reportId}", path: { reportId } }), orPartial(reportSchema));

/** Decides a report. Which other open reports close with it depends on the verdict. */
export const resolveReport = (reportId: string, body: ResolveReport["body"]): Promise<void> =>
  apiSend({
    method: "PATCH",
    path: apiPath<ResolveReport>({ url: "/api/v2/admin/reports/{reportId}", path: { reportId } }),
    body,
  });

/** Keeps a report and its evidence until then, in place of any hold it has. That can also make a hold shorter. */
export const setHold = (reportId: string, body: SetHold["body"]): Promise<void> =>
  apiSend({
    method: "PUT",
    path: apiPath<SetHold>({ url: "/api/v2/admin/reports/{reportId}/hold", path: { reportId } }),
    body,
  });

/** What a page showed about a hold, if there was one. The API refuses a new one when it is no longer so. */
export type ShownHold = SetHold["body"]["shown"];

/** The same for a release, for which there has to be one. */
export type ShownHeld = Pick<Report, "status" | "authorityReportedAt"> &
  Required<Omit<ReleaseHold["query"], "authorityReportedAt">>;

/** Ends a hold. A report that went to the authorities stays held until a year after that. */
export const releaseHold = (reportId: string, { authorityReportedAt, ...shown }: ShownHeld): Promise<void> =>
  apiSend({
    method: "DELETE",
    path: apiPath<ReleaseHold>({
      url: "/api/v2/admin/reports/{reportId}/hold",
      path: { reportId },
      query: { ...shown, authorityReportedAt: authorityReportedAt ?? undefined },
    }),
  });

/** Writes down that a report went to the authorities, in place of the number the page showed, and holds it for a year. */
export const recordAuthorityReport = (reportId: string, body: RecordAuthorityReport["body"]): Promise<void> =>
  apiSend({
    method: "PUT",
    path: apiPath<RecordAuthorityReport>({
      url: "/api/v2/admin/reports/{reportId}/authority-report",
      path: { reportId },
    }),
    body,
  });
