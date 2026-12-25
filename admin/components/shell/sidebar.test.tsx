import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isCurrent, navigation, navigationFor } from "@/components/shell/navigation";
import { Sidebar } from "@/components/shell/sidebar";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const account = { name: "Dana Okafor", username: "dana", role: "MODERATOR" } as const;

afterEach(cleanup);

describe("Sidebar", () => {
  it("marks the page you are on", () => {
    render(<Sidebar account={account} groups={navigation} />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
  });

  it("leaves out groups that have no pages yet", () => {
    render(<Sidebar account={account} groups={navigation} />);
    const empty = navigation.filter((group) => group.items.length === 0);
    empty.forEach((group) => expect(screen.queryByText(group.label!)).toBeNull());
  });

  it("opens with the Menu button, and Escape closes it and returns to the button", () => {
    render(<Sidebar account={account} groups={navigation} />);
    const toggle = screen.getByRole("button", { name: "Menu" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(screen.getByRole("link", { name: "Overview" }), { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });
});

describe("AccountMenu", () => {
  it("shows the role, and Sign Out once opened", () => {
    render(<Sidebar account={account} groups={navigation} />);
    const button = screen.getByRole("button", { name: /Dana Okafor.*Moderator/ });
    expect(screen.queryByRole("link", { name: "Sign Out" })).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("link", { name: "Sign Out" }).getAttribute("href")).toBe("/auth/logout");
  });

  it("closes on Escape and on a press elsewhere", () => {
    render(<Sidebar account={account} groups={navigation} />);
    const button = screen.getByRole("button", { name: /Dana Okafor/ });
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("link", { name: "Sign Out" }), { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("calls someone who isn't staff Work Only", () => {
    render(<Sidebar account={{ ...account, role: null }} groups={navigation} />);
    expect(screen.getByRole("button", { name: /Dana Okafor.*Work Only/ })).toBeDefined();
  });

  it.each([
    [{ ...account, name: null }, "@dana"],
    [{ name: null, username: null, role: "ADMIN" as const }, "Staff"],
  ])("still names someone without a full name", (incomplete, shown) => {
    render(<Sidebar account={incomplete} groups={navigation} />);
    expect(screen.getByRole("button", { name: new RegExp(shown) })).toBeDefined();
  });
});

describe("Escape after a click", () => {
  // Safari doesn't focus a button when it is clicked, and neither does fireEvent.
  it.each(["Menu", /Dana Okafor/])("closes %s", (name) => {
    render(<Sidebar account={account} groups={navigation} />);
    const button = screen.getByRole("button", { name });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("navigationFor", () => {
  const shown = (who: Parameters<typeof navigationFor>[0]) =>
    navigationFor(who).flatMap(({ items }) => items.map(({ href }) => href));

  it("shows someone with Work Only access nothing but the tracker", () => {
    expect(shown({ isStaff: false, hasTracker: true })).toEqual(["/issues", "/agents"]);
  });

  it("leaves the tracker out when it has no database", () => {
    expect(shown({ isStaff: true, hasTracker: true })).toContain("/issues");
    expect(shown({ isStaff: true, hasTracker: false })).not.toContain("/issues");
    expect(shown({ isStaff: false, hasTracker: false })).toEqual([]);
  });
});

describe("isCurrent", () => {
  it.each([
    ["/", "/", true],
    ["/", "/reports", false],
    ["/reports", "/reports/one", true],
    ["/reports", "/reports-archive", false],
  ])("%s on %s is %s", (href, pathname, expected) => {
    expect(isCurrent(href, pathname)).toBe(expected);
  });
});
