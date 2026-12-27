import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";

afterEach(cleanup);

describe("Button", () => {
  it("doesn't submit a form unless asked to", () => {
    render(<Button>Export List</Button>);
    expect(screen.getByRole("button", { name: "Export List" }).getAttribute("type")).toBe("button");
  });

  it("does nothing when disabled", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Suspend Event
      </Button>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Suspend Event" }));
    expect(onClick).not.toHaveBeenCalled();
  });
});
