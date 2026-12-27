import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AccountEvents } from "@/features/accounts/account-events";
import { AccountFacts } from "@/features/accounts/account-facts";
import { AccountFigures } from "@/features/accounts/account-figures";
import type { Account } from "@/lib/api/accounts";
import { sampleOpenAccount } from "@/testing/sample-account";

afterEach(cleanup);

const show = (changes: Partial<Account> = {}) => {
  const account = sampleOpenAccount(changes);
  render(
    <>
      <AccountFigures account={account} />
      <AccountEvents account={account} />
      <AccountFacts account={account} />
    </>,
  );
};

it("says what the counts leave out", () => {
  show();
  expect(screen.getByText("1 person, not counting you")).toBeTruthy();
  expect(screen.getByText("2 people")).toBeTruthy();
  expect(screen.getByText(/^Not counting any about you\./)).toBeTruthy();
});

it("says why your own account doesn't show who blocked it", () => {
  show({ blocksReceived: null });
  expect(screen.getByText(/because this is your own account/)).toBeTruthy();
  expect(screen.queryByText(/not counting/i)).toBeNull();
});

it("counts the organized events only when all of them are here", () => {
  show();
  expect(screen.getByText("1 organized")).toBeTruthy();
  cleanup();
  const { events } = sampleOpenAccount();
  show({ eventCount: 80, events: { ...events, nextCursor: "abc" } });
  expect(screen.queryByText("1 organized")).toBeNull();
  expect(screen.getByRole("link", { name: "View All Events" }).getAttribute("href")).toMatch(/\/events$/);
});

it("doesn't say that terms were never accepted when the date is only missing", () => {
  show({ termsAcceptedAt: null });
  expect(screen.getByText("Before the date was kept")).toBeTruthy();
});

it("leads to the reports it counts, to the open ones first", () => {
  show();
  const { id } = sampleOpenAccount();
  const hrefs = ["View Reports Received", "View Reports Filed"].map((name) =>
    screen.getByRole("link", { name }).getAttribute("href"),
  );
  expect(hrefs).toEqual([`/reports?about=${id}`, `/reports?tab=closed&by=${id}`]);
});

it("doesn't lead to reports that no list has", () => {
  show({ reportsFiled: { total: 0, open: 0, upheld: 0, dismissed: 0 }, blocksReceived: null });
  expect(screen.queryByRole("link", { name: /^View Reports/ })).toBeNull();
});
