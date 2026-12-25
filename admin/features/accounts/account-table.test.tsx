import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AccountTable } from "@/features/accounts/account-table";
import { readView } from "@/features/accounts/account-view";
import type { AccountListItem } from "@/lib/api/accounts";
import { sampleAccount } from "@/testing/sample-account";

const show = async (items: AccountListItem[], address = {}) =>
  render(await AccountTable({ accounts: Promise.resolve({ items, nextCursor: null }), view: readView(address) }));

afterEach(cleanup);

describe("AccountTable", () => {
  it("shows both when an account is suspended and being deleted", async () => {
    const at = "2026-12-10T15:00:00.000Z";
    await show([sampleAccount({ suspendedAt: at, deletionStartedAt: at })]);
    const row = within(screen.getByRole("row", { name: /Petra Lund@petra.lund/ }));
    expect(row.getByText("Suspended")).toBeTruthy();
    expect(row.getByText("Being Deleted")).toBeTruthy();
    expect(row.queryByText("Active")).toBeNull();
  });

  it("says why someone has no name", async () => {
    await show([sampleAccount({ name: null, username: null })]);
    expect(screen.getByRole("rowheader").textContent).toBe("No Name YetHasn’t finished signing up");
  });

  it("offers a way out when nothing matches, and only then", async () => {
    await show([], { q: "nobody" });
    expect(screen.getByRole("link", { name: "Clear Filters" }).getAttribute("href")).toBe("/accounts");
    cleanup();
    await show([]);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
