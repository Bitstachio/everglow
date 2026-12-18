import "../testing/native-mocks";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { useState } from "react";
import { clampGalleryUploadedRange, DEFAULT_GALLERY_FILTERS, type GalleryFilters } from "../lib/gallery-filters";
import { GalleryFiltersSheet } from "./gallery-filters-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const onApply = jest.fn();

/** Holds the draft as the event page does. */
const Filters = ({ from = null, to = null }: { from?: string | null; to?: string | null }) => {
  const [draft, setDraft] = useState<GalleryFilters>({
    ...DEFAULT_GALLERY_FILTERS,
    uploadedFrom: from,
    uploadedTo: to,
  });
  return (
    <GalleryFiltersSheet
      visible
      draft={draft}
      participants={[]}
      galleryOpensAt={new Date(2026, 10, 3, 18).toISOString()}
      onClose={jest.fn()}
      onToggleAddedBy={jest.fn()}
      onSetAddedBy={jest.fn()}
      onResetAddedBy={jest.fn()}
      onChangeUploadedFrom={(day) => setDraft((current) => clampGalleryUploadedRange(current, "uploadedFrom", day))}
      onChangeUploadedTo={(day) => setDraft((current) => clampGalleryUploadedRange(current, "uploadedTo", day))}
      onReset={() => setDraft(DEFAULT_GALLERY_FILTERS)}
      onApply={() => onApply(draft)}
    />
  );
};

const from = () => screen.getByRole("button", { name: "Filter uploaded from date" });
const to = () => screen.getByRole("button", { name: "Filter uploaded to date" });

beforeEach(() => {
  onApply.mockReset();
  // Friday 20 November 2026; the gallery opened on Tuesday the 3rd.
  jest.useFakeTimers({ now: new Date(2026, 10, 20, 12), advanceTimers: true });
});

afterEach(() => {
  jest.useRealTimers();
});

test("sets both ends of the range from the calendar, then applies them", async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderWithI18n(<Filters />);

  await user.press(from());
  expect(screen.getByRole("header", { name: "Uploaded from" })).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Thu, 5 Nov" }));
  await user.press(screen.getByRole("button", { name: "Set Thu, 5 Nov" }));
  expect(from()).toHaveTextContent("Thu, 5 Nov");

  await user.press(to());
  expect(screen.getByRole("header", { name: "Uploaded to" })).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Mon, 9 Nov" }));
  await user.press(screen.getByRole("button", { name: "Set Mon, 9 Nov" }));
  expect(to()).toHaveTextContent("Mon, 9 Nov");

  await user.press(screen.getByRole("button", { name: "Apply" }));
  expect(onApply).toHaveBeenCalledWith({ addedByIds: [], uploadedFrom: "2026-11-05", uploadedTo: "2026-11-09" });
});

test("only the days from the gallery's opening to today can be picked", async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderWithI18n(<Filters />);
  await user.press(from());

  expect(screen.getByRole("button", { name: "Mon, 2 Nov, can’t be picked" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Tue, 3 Nov" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Fri, 20 Nov" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Sat, 21 Nov, can’t be picked" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
});

test("back leaves the day as it was", async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderWithI18n(<Filters from="2026-11-05" />);

  await user.press(from());
  expect(screen.getByRole("button", { name: "Thu, 5 Nov" })).toBeSelected();
  await user.press(screen.getByRole("button", { name: "Tue, 10 Nov" }));
  await user.press(screen.getByRole("button", { name: "Back to filters" }));

  expect(from()).toHaveTextContent("Thu, 5 Nov");
});

test("a From past To moves To along, and Reset clears both", async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderWithI18n(<Filters from="2026-11-05" to="2026-11-09" />);

  await user.press(from());
  await user.press(screen.getByRole("button", { name: "Thu, 12 Nov" }));
  await user.press(screen.getByRole("button", { name: "Set Thu, 12 Nov" }));
  expect(from()).toHaveTextContent("Thu, 12 Nov");
  expect(to()).toHaveTextContent("Thu, 12 Nov");

  await user.press(screen.getByRole("button", { name: "Reset" }));
  expect(from()).toHaveTextContent("Select day");
  expect(to()).toHaveTextContent("Select day");
});
