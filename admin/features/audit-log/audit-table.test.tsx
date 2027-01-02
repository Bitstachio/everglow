import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditTable } from "@/features/audit-log/audit-table";
import { readView } from "@/features/audit-log/audit-view";
import type { AuditEntry } from "@/lib/api/audit-log";
import { sampleAuditEntry } from "@/testing/sample-audit-entry";

const SOMEONE = "a0000000-0000-4000-8000-000000000001";
const noName = { id: SOMEONE, name: null, username: null };
const inEvent = { report: null, event: { id: "e0000000-0000-4000-8000-000000000001", title: "Lake weekend" } };

const show = async (items: AuditEntry[], address = {}) =>
  render(await AuditTable({ entries: Promise.resolve({ items, nextCursor: null }), view: readView(address) }));
const action = () => screen.getByRole("rowheader").textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("AuditTable", () => {
  it("leads to the report, and to what one person did with the other filters kept", async () => {
    await show([sampleAuditEntry()], { since: "week", after: "c2" });
    expect(screen.getByRole("link", { name: "Spam Report" }).getAttribute("href")).toBe(
      "/reports/7c1e0000-0000-4000-8000-00000000a94f",
    );
    expect(screen.getByRole("link", { name: "Dana Okafor" }).getAttribute("href")).toBe(
      `/audit-log?by=${sampleAuditEntry().actor.id}&since=week`,
    );
  });

  it("names staff without leading to an account, or showing an ID nobody needs", async () => {
    await show([sampleAuditEntry()], { by: sampleAuditEntry().actor.id });
    const row = within(screen.getByRole("row", { name: /Dana Okafor/ }));
    expect(row.getByText("Dana Okafor").closest("a")).toBeNull();
    expect(row.queryByText("a000…0009")).toBeNull();
  });

  it("shows the ID of whatever has no name left, and doesn't link to a report that is gone", async () => {
    await show([
      sampleAuditEntry({
        action: "REPORT_MEMBER_REMOVED",
        actor: { ...noName, id: "b0000000-0000-4000-8000-000000000002" },
        report: { id: "7c1e0000-0000-4000-8000-00000000a94f", reason: null, targetType: null },
        event: { id: "e0000000-0000-4000-8000-000000000001", title: null },
        account: noName,
      }),
    ]);
    const row = within(screen.getByRole("row", { name: /Removed a reported member/ }));
    expect(row.getByText("Deleted report")).toBeTruthy();
    expect(row.getByText("Unknown staff member")).toBeTruthy();
    for (const id of ["b000…0002", "7c1e…a94f", "e000…0001", "a000…0001"]) expect(row.getByText(id)).toBeTruthy();
    expect(row.queryByRole("link", { name: /Report/ })).toBeNull();
  });

  it("leads to an account, and not to one whose name is gone", async () => {
    const account = { id: "a0000000-0000-4000-8000-000000000001", name: "Petra Lund", username: "petra.lund" };
    await show([
      sampleAuditEntry({ action: "REPORT_MEMBER_REMOVED", account }),
      sampleAuditEntry({ id: "2", action: "ACCOUNT_SUSPENDED", report: null, event: null, account }),
      sampleAuditEntry({ id: "3", action: "ACCOUNT_SUSPENDED", report: null, event: null, account: noName }),
    ]);
    const links = screen.getAllByRole("link").filter((link) => link.getAttribute("href")?.startsWith("/accounts"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `/accounts/${account.id}`,
      `/accounts/${account.id}`,
    ]);
  });

  it("names a deleted account as such, with its ID, once its name is gone", async () => {
    await show([sampleAuditEntry({ action: "ACCOUNT_DELETED", report: null, event: null, account: noName })]);
    const row = within(screen.getByRole("row", { name: /Deleted an account/ }));
    expect(row.getByText("Deleted account")).toBeTruthy();
    expect(row.getByText("a000…0001")).toBeTruthy();
    expect(row.queryByRole("link", { name: /account/i })).toBeNull();
  });

  it("leads to an event, also from a report's entry, unless it is deleted", async () => {
    await show([
      sampleAuditEntry({ ...inEvent, action: "EVENT_SUSPENDED" }),
      sampleAuditEntry({ ...inEvent, id: "2", action: "EVENT_DELETED" }),
      sampleAuditEntry({ id: "3" }),
    ]);
    const links = screen.getAllByRole("link").filter((link) => link.getAttribute("href")?.startsWith("/events"));
    expect(links).toHaveLength(2);
  });

  it.each<[Partial<AuditEntry>, string]>([
    [{ action: "REPORT_DISMISSED", details: { closedReports: 1, deletedPhotos: 0 } }, "Dismissed a report"],
    [
      { action: "REPORT_UPHELD", details: { closedReason: "EVENT_SUSPENDED", authorityReported: false } },
      "Upheld a reportNo report to the authorities was on record.",
    ],
    [{ action: "REPORT_UPHELD", details: { authorityReported: true } }, "Upheld a report"],
    [
      { action: "REPORT_DISMISSED", details: { closedReports: 3, reviewLifted: true }, ownCase: true },
      "Dismissed a report3 reports closed together. The event’s review ended. Their own case, with nobody else to take it.",
    ],
    [
      { ...inEvent, action: "EVENT_DELETED", details: { closedReports: 1, deletedPhotos: 12 } },
      "Deleted an event1 report closed. 12 photos deleted.",
    ],
    [
      { ...inEvent, action: "EVENT_EDITED", details: { titleChanged: true, descriptionChanged: false } },
      "Changed an event’s textNew title.",
    ],
    [
      {
        ...inEvent,
        action: "EVENT_RESTORED",
        details: { closedReports: 0, galleryClosesAt: "2026-12-28T12:00:00.000Z" },
      },
      "Restored an eventIts gallery got days back and now closes Dec 28, 2026, 7:00 AM.",
    ],
    [
      { ...inEvent, action: "EVENT_RESTORED", details: { closedReports: 0, galleryClosesAt: null } },
      "Restored an event",
    ],
    [{ action: "REPORT_HOLD_RELEASED", details: { holdUntil: null } }, "Released a hold on a report"],
    [
      { action: "REPORT_HOLD_RELEASED", details: { holdUntil: "2027-12-18T12:00:00.000Z" } },
      "Released a hold on a reportStill kept until Dec 18, 2027, 7:00 AM, because it went to the authorities.",
    ],
    [
      { action: "REPORT_HOLD_SET", details: { holdUntil: "2027-12-19T04:59:59.999Z", holdReason: "CHILD_SAFETY" } },
      "Set a hold on a reportKept until Dec 18, 2027. Reason: child safety.",
    ],
    [
      { action: "REPORT_AUTHORITY_REPORTED", details: { referenceReplaced: true } },
      "Recorded a report to the authoritiesIt replaced another report number.",
    ],
    [{ action: "UNKNOWN", details: { holdReason: "UNKNOWN" } }, "Something this dashboard doesn’t know yet"],
  ])("says what happened, case %#", async (entry, text) => {
    vi.stubEnv("TZ", "America/Toronto");
    await show([sampleAuditEntry(entry)]);
    expect(action()).toBe(text);
  });

  it("offers a way out when nothing matches, and only then", async () => {
    await show([], { action: "event-deleted" });
    expect(screen.getByRole("link", { name: "Clear Filters" }).getAttribute("href")).toBe("/audit-log");
    cleanup();
    await show([]);
    expect(screen.getByRole("heading", { name: "Nothing Yet" })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
