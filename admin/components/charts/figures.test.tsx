import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BarList } from "@/components/charts/bar-list";
import { Sparkline } from "@/components/charts/sparkline";
import { StatTile } from "@/components/charts/stat-tile";
import { Steady } from "@/components/charts/steady";
import { StepBars, worstSteps } from "@/components/charts/step-bars";

afterEach(cleanup);

const rowTexts = () => screen.getAllByRole("listitem").map((row) => row.textContent);

describe("BarList", () => {
  it("prints every number, and tells nothing from not counted", () => {
    render(
      <BarList
        bars={[
          { label: "Spam", value: 21 },
          { label: "Violence", value: 0 },
          { label: "Other", value: null },
        ]}
      />,
    );
    expect(rowTexts()).toEqual(["Spam21", "Violence0", "OtherNot counted"]);
  });

  it("copes with nothing but zeros", () => {
    render(<BarList bars={[{ label: "Spam", value: 0 }]} />);
    expect(rowTexts()).toEqual(["Spam0"]);
  });
});

describe("StepBars", () => {
  it("says what is left and what each step lost", () => {
    render(
      <StepBars
        steps={[
          { label: "Signed Up", value: 200 },
          { label: "Onboarded", value: 190 },
          { label: "In an Event", value: 100 },
        ]}
      />,
    );
    expect(rowTexts()).toEqual([
      "Signed Up200 · 100%",
      "Onboarded190 · 95%10 stopped here",
      "In an Event100 · 50%90 stopped here",
    ]);
  });

  it("marks no step as the worst when nobody was lost", () => {
    expect(
      worstSteps([
        { label: "a", value: 3 },
        { label: "b", value: 3 },
      ]),
    ).toEqual([]);
    expect(
      worstSteps([
        { label: "a", value: 0 },
        { label: "b", value: 0 },
      ]),
    ).toEqual([]);
    expect(
      worstSteps([
        { label: "a", value: 9 },
        { label: "b", value: 8 },
        { label: "c", value: 2 },
      ]),
    ).toEqual([2]);
  });

  it("marks every step that lost the most, and not only the first", () => {
    render(
      <StepBars
        steps={[
          { label: "Signed Up", value: 9 },
          { label: "Onboarded", value: 6 },
          { label: "In an Event", value: 3 },
        ]}
      />,
    );
    expect(screen.getAllByText("3 stopped here").map(({ className }) => /text-red/.test(className))).toEqual([
      true,
      true,
    ]);
  });
});

describe("StatTile", () => {
  it("shows a number that wasn't measured as such, without its comparison", () => {
    render(
      <StatTile label="Photos Stored" value={null} missing="Not measured" aside={{ text: "286 GB" }}>
        In open galleries.
      </StatTile>,
    );
    expect(screen.getByText("Not measured")).toBeDefined();
    expect(screen.queryByText("286 GB")).toBeNull();
  });
});

describe("Sparkline", () => {
  const pathOf = (values: (number | null)[]) =>
    render(<Sparkline values={values} />)
      .container.querySelector("path")
      ?.getAttribute("d");

  it("says where it starts and ends", () => {
    render(<Sparkline values={[0.4, 0.5, 0.55]} format="percent" />);
    expect(screen.queryByText("From 40% to 55%")).not.toBeNull();
  });

  it("leaves a gap where a number is missing", () => {
    expect(pathOf([0, 5, null, 10, 0])).toBe("M0 100L25 50M75 0L100 100");
  });

  it("draws a number that never moved through the middle", () => {
    expect(pathOf([3, 3, 3])).toBe("M0 50L50 50L100 50");
  });

  it("doesn’t call two numbers a trend", () => {
    render(<Sparkline values={[null, 2, 3]} />);
    expect(screen.queryByText("Too few numbers")).not.toBeNull();
  });
});

describe("Steady", () => {
  it("keeps its placeholder under the content, out of sight and unread", () => {
    render(
      <Steady placeholder={<h2>New Accounts</h2>}>
        <h2>New Accounts</h2>
      </Steady>,
    );
    expect(screen.getAllByRole("heading", { name: "New Accounts" })).toHaveLength(1);
  });
});
