import "../testing/native-mocks";
import { renderWithI18n } from "@/testing/render";
import { screen, within } from "@testing-library/react-native";
import { HomeEventsFiltersSheet } from "./home-events-filters-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const renderFilters = () =>
  renderWithI18n(
    <HomeEventsFiltersSheet
      visible
      draft={{ statuses: [], roles: [], sortDirection: "asc" }}
      onClose={jest.fn()}
      onToggleStatus={jest.fn()}
      onToggleRole={jest.fn()}
      onChangeSort={jest.fn()}
      onReset={jest.fn()}
      onApply={jest.fn()}
    />,
  );

// Three equal chips left "Participant" 81 of the 99 points it needs on a small phone.
test.each(["Open", "Upcoming", "Closed", "Organizer", "Participant", "Viewer"])(
  "the %s chip is never narrower than its word",
  async (word) => {
    await renderFilters();
    const label = screen.getByText(word);
    expect(label).toHaveProp("numberOfLines", 1);
    expect(label.parent).toHaveProp("className", expect.stringMatching(/\bgrow\b/));
    expect(label.parent).toHaveProp("className", expect.not.stringMatching(/\bflex-1\b/));
  },
);

test("the two sort chips share the row, and wrap before a word would be cut", async () => {
  await renderFilters();
  for (const word of ["Earliest", "Latest"]) {
    const chip = screen.getByRole("button", { name: word });
    expect(chip).toHaveProp("className", expect.stringMatching(/min-w-\[48%\] grow/));
    expect(chip).toHaveProp("className", expect.not.stringMatching(/\bflex-1\b/));
    expect(chip.parent).toHaveProp("className", expect.stringMatching(/\bflex-wrap\b/));
  }
});

test("Reset and Apply stay in view while the choices scroll", async () => {
  await renderFilters();
  const footer = within(screen.getByTestId("sheet-footer"));
  expect(footer.getByRole("button", { name: "Reset" })).toBeOnTheScreen();
  expect(footer.getByRole("button", { name: "Apply" })).toBeOnTheScreen();
  expect(within(screen.getByTestId("sheet-body")).queryByRole("button", { name: "Apply" })).toBeNull();
});
