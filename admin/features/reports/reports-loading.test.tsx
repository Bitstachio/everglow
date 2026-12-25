import { cleanup, render, screen } from "@testing-library/react";
import { useSearchParams } from "next/navigation";
import { afterEach, expect, it, vi } from "vitest";
import { ReportsLoading } from "@/features/reports/reports-loading";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useSearchParams: vi.fn() }));

afterEach(cleanup);

/** The page and its loading screen share everything but the reports, so this is about reading the address. */
it("shows the tab, the filters and the columns the address asks for", () => {
  const address = "tab=closed&q=lake&reason=spam&outcome=dismissed&queue=organizers&page=3&after=c2&after=c3";
  vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams(address) as ReturnType<typeof useSearchParams>);
  render(<ReportsLoading />);

  expect(screen.getAllByRole("link", { current: "page" }).map((link) => link.textContent)).toEqual(["Closed"]);
  expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("lake");
  for (const name of ["Reason: Spam", "Outcome: Dismissed", "Closed In: Closed in Organizers"]) {
    expect(screen.getByRole("button", { name })).toBeTruthy();
  }
  expect(screen.getByText("What Happened")).toBeTruthy();
  expect(screen.getByText("Page 3")).toBeTruthy();
});
