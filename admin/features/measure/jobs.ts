import type { BadgeTone } from "@/components/ui/badge";
import type { AppHealth } from "@/features/measure/api";

export type Job = AppHealth["jobs"][number];

const names: Record<string, string> = {
  "event.gallery_close": "Close galleries",
  "event.gallery_closing_reminder": "Remind before closing",
  "event.gallery_open_notify": "Announce opened galleries",
  "event.new_photos_notify": "Tell about new photos",
  "notification.receipts": "Check push receipts",
  "notification.retention": "Purge old notifications",
  "notification.send": "Send notifications",
  "photo.hash_backfill": "Fingerprint older photos",
  "photo.pending_cleanup": "Clean up unfinished uploads",
  "report.evidence_job": "Evidence and retention",
  "report.stale_check": "Check overdue reports",
  "request_key.retention": "Purge old request keys",
  "storage.orphan_reconcile": "Find orphaned files",
  "totals.daily": "Count the day",
  "user.account.deletion_reconcile": "Finish account deletions",
};

/** A job that is newer than this dashboard shows its own name. */
export const jobName = (job: string) => names[job] ?? job;

const statuses: Record<Job["status"], { label: string; tone: BadgeTone }> = {
  LATE: { label: "Late", tone: "red" },
  FAILING: { label: "Failing", tone: "red" },
  NOT_SEEN: { label: "Not Seen Yet", tone: "gray" },
  RUNNING: { label: "Running", tone: "green" },
  HEALTHY: { label: "Healthy", tone: "green" },
  SWITCHED_OFF: { label: "Switched Off", tone: "gray" },
  UNKNOWN: { label: "Unknown", tone: "amber" },
};

/** A job that works again after failing this week still deserves a look. */
export const jobStatus = ({ status, failuresLast7Days }: Pick<Job, "status" | "failuresLast7Days">) =>
  status === "HEALTHY" && failuresLast7Days > 0 ? { label: "Warning", tone: "amber" as const } : statuses[status];

/** In the time zone the whole dashboard counts in, whatever the job's own is. */
const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });

const clockTime = (hour: number, minute: number, timeZone: string, now: number) => {
  // The dashboard only has to convert UTC. A job that runs on Toronto time already says the right hour.
  const at = new Date(now).setUTCHours(hour, minute, 0, 0);
  const text =
    timeZone === "UTC"
      ? clock.format(at)
      : new Date(at).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
  return text.replace(/\u202f/g, " ").replace(":00", "");
};

/** "Every 5 minutes" or "Daily, 11 PM", for the kinds of schedule Everglow uses. Anything else shows as it is. */
export const scheduleOf = ({ cron, timeZone }: Pick<Job, "cron" | "timeZone">, now: number) => {
  // A cron with six fields starts with the second, which nobody plans by.
  const [minute = "", hour = "", ...rest] = cron.trim().split(/\s+/).slice(-5);
  if (/^\S*[*,/-]\S*(\s+\S+){5}$/.test(cron.trim())) return cron;
  if (rest.join(" ") !== "* * *" || !["UTC", "America/Toronto"].includes(timeZone)) return cron;

  if (hour === "*") {
    if (minute === "*" || minute === "*/1") return "Every minute";
    const step = /^\*\/(\d+)$/.exec(minute)?.[1];
    if (step) return `Every ${step} minutes`;
    return /^\d+$/.test(minute) ? "Every hour" : cron;
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour))
    return `Daily, ${clockTime(Number(hour), Number(minute), timeZone, now)}`;
  return cron;
};

/** "0.4s", "41s" or "3m 12s". */
export const runTime = (ms: number) => {
  if (ms < 9950) return `${Math.max(ms / 1000, 0.1).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return seconds % 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds / 60}m`;
};
