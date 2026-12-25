import type { AuditEntry } from "@/lib/api/audit-log";

/** A made-up entry for tests: Dana opened a report. */
export const sampleAuditEntry = (changes: Partial<AuditEntry> = {}): AuditEntry => ({
  id: "d0000000-0000-4000-8000-000000000001",
  createdAt: "2026-12-18T19:12:00.000Z",
  action: "REPORT_VIEWED",
  actor: { id: "a0000000-0000-4000-8000-000000000009", name: "Dana Okafor", username: "dana" },
  report: { id: "7c1e0000-0000-4000-8000-00000000a94f", reason: "SPAM", targetType: "PHOTO" },
  event: { id: "e0000000-0000-4000-8000-000000000001", title: "Lake weekend" },
  account: null,
  ownCase: false,
  details: null,
  ...changes,
});
