import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LinkMenu } from "@/components/ui/link-menu";

afterEach(cleanup);

const items = [
  { label: "Any Assignee", href: "/issues", current: false },
  { label: "Sam Reyes", href: "/issues?assignee=sam", current: true },
];

it("says what is chosen, marks it, and closes when another is", () => {
  // The tests' DOM has no popover. A real browser has to check that it opens.
  const hidePopover = vi.fn();
  Object.assign(HTMLElement.prototype, { hidePopover });

  render(<LinkMenu label="Assignee" value="Sam Reyes" items={items} />);
  const button = screen.getByRole("button", { name: "Assignee: Sam Reyes" });
  const panel = document.getElementById(button.getAttribute("popovertarget")!);
  expect(panel?.contains(screen.getByRole("link", { name: "Any Assignee", hidden: true }))).toBe(true);
  expect(screen.getByRole("link", { current: true, hidden: true }).textContent).toBe("Sam Reyes");

  fireEvent.click(screen.getByRole("link", { name: "Any Assignee", hidden: true }));
  expect(hidePopover).toHaveBeenCalledOnce();
});
