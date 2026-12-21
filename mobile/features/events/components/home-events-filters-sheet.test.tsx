import "../testing/native-mocks";
import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { HomeEventsFiltersSheet } from "./home-events-filters-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

// Three equal chips left "Participant" 81 of the 99 points it needs on a small phone.
test.each(["Open", "Upcoming", "Closed", "Organizer", "Participant", "Viewer"])(
  "the %s chip is never narrower than its word",
  async (word) => {
    await renderWithI18n(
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
    const label = screen.getByText(word);
    expect(label).toHaveProp("numberOfLines", 1);
    expect(label.parent).toHaveProp("className", expect.stringMatching(/\bgrow\b/));
    expect(label.parent).toHaveProp("className", expect.not.stringMatching(/\bflex-1\b/));
  },
);
