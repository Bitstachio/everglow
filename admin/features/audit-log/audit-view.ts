import { z } from "zod";
import { actionLabels } from "@/features/audit-log/action-labels";
import type { AuditFilters } from "@/lib/api/audit-log";
import type { AdminAuditAction } from "@/lib/api/generated";
import { cursorOf, type ListPage, readPage, writePage } from "@/lib/list-page";
import { DAY } from "@/lib/time";

const spans = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };

export type Since = keyof typeof spans;

/** What the address asks for. */
export type AuditView = {
  /** Only what this moderator or admin did. */
  actorId: string | null;
  action: AdminAuditAction | null;
  /** Only the last day, week, month or year. */
  since: Since | null;
  page: ListPage;
};

/** "event-suspended" in the address. */
const slugOf = (action: AdminAuditAction) => action.toLowerCase().replaceAll("_", "-");

const actionOf = (slug: unknown) =>
  (Object.keys(actionLabels) as AdminAuditAction[]).find((action) => slugOf(action) === slug) ?? null;

/** Anyone can write anything in the address, so whatever isn't known is left out. */
const viewSchema = z.object({
  actorId: z.uuid().nullable().catch(null),
  since: z.enum(["day", "week", "month", "year"]).nullable().catch(null),
});

type SearchParams = Record<string, string | string[] | undefined>;

export const readView = ({ by, action, since, ...rest }: SearchParams): AuditView => ({
  ...viewSchema.parse({ actorId: by, since }),
  action: actionOf(action),
  page: readPage(rest),
});

export const viewHref = ({ actorId, action, since, page }: AuditView) => {
  const params = new URLSearchParams();
  if (actorId) params.set("by", actorId);
  if (action) params.set("action", slugOf(action));
  if (since) params.set("since", since);
  writePage(params, page);
  return params.size ? `/audit-log?${params}` : "/audit-log";
};

/** What to ask the API for. */
export const viewFilters = ({ actorId, action, since, page }: AuditView, now: number): AuditFilters => ({
  actorId: actorId ?? undefined,
  action: action ? [action] : undefined,
  createdAfter: since ? new Date(now - spans[since]).toISOString() : undefined,
  cursor: cursorOf(page) ?? undefined,
});

export const isFiltered = ({ actorId, action, since }: AuditView) => Boolean(actorId ?? action ?? since);
