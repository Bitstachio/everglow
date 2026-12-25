import "server-only";
import { z } from "zod";
import { apiGet } from "@/lib/api/client";
import type { AdminAuditLogControllerListData as ListAuditLog } from "@/lib/api/generated";
import {
  zAdminAuditAction,
  zAdminAuditDetailsDto,
  zAdminAuditEntryResponseDto,
  zAdminAuditListResponseDto,
  zAdminAuditReportDto,
  zReportClosedReason,
  zReportHoldReason,
  zReportReason,
  zReportTargetType,
} from "@/lib/api/generated/zod.gen";
import { orUnknown } from "@/lib/api/or-unknown";
import { apiPath } from "@/lib/api/path";

/** Everything here only says what happened, so one new kind of action never shuts the whole log. */
const entrySchema = zAdminAuditEntryResponseDto.extend({
  action: orUnknown(zAdminAuditAction),
  report: zAdminAuditReportDto
    .extend({ reason: orUnknown(zReportReason).nullable(), targetType: orUnknown(zReportTargetType).nullable() })
    .nullable(),
  details: zAdminAuditDetailsDto
    .extend({
      holdReason: orUnknown(zReportHoldReason).optional(),
      closedReason: orUnknown(zReportClosedReason).optional(),
    })
    .nullable(),
});
const auditPageSchema = zAdminAuditListResponseDto.extend({ items: z.array(entrySchema) });

export type AuditPage = z.infer<typeof auditPageSchema>;
export type AuditEntry = AuditPage["items"][number];
export type AuditFilters = NonNullable<ListAuditLog["query"]>;

/** One page of what moderators and admins did, newest first. The API logs who read it. */
export const listAuditLog = (query: AuditFilters): Promise<AuditPage> =>
  apiGet(apiPath<ListAuditLog>({ url: "/api/v2/admin/audit-log", query }), auditPageSchema);
