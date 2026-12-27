import "../testing/native-mocks";
import { colorTokens } from "@/theme/tokens";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, within } from "@testing-library/react-native";
import { useState } from "react";
import { clampGalleryUploadedRange, DEFAULT_GALLERY_FILTERS, type GalleryFilters } from "../lib/gallery-filters";
import { buildParticipant } from "../testing/fixtures";
import type { EventParticipantResponseDto } from "../types";
import { GalleryFiltersSheet } from "./gallery-filters-sheet";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const onApply = jest.fn();

/** Holds the draft as the event page does. */
const Filters = ({
  from = null,
  to = null,
  galleryOpensAt = new Date(2026, 10, 3, 18).toISOString(),
  // The phone's own zone unless a test puts the event elsewhere.
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  participants = [],
}: {
  from?: string | null;
  to?: string | null;
  galleryOpensAt?: string;
  timezone?: string;
  participants?: EventParticipantResponseDto[];
}) => {
  const [draft, setDraft] = useState<GalleryFilters>({
    ...DEFAULT_GALLERY_FILTERS,
    uploadedFrom: from,
    uploadedTo: to,
  });
  return (
    <GalleryFiltersSheet
      visible
      draft={draft}
      participants={participants}
      galleryOpensAt={galleryOpensAt}
      timezone={timezone}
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

test("the date fields and the days react while pressed", async () => {
  const reacts = expect.stringContaining("active:");
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderWithI18n(<Filters />);

  expect(from()).toHaveProp("className", reacts);
  expect(to()).toHaveProp("className", reacts);
  await user.press(from());
  expect(screen.getByRole("button", { name: "Thu, 5 Nov" })).toHaveProp("className", reacts);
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

// 10:30 UTC: still the 3rd and the 20th in Honolulu, already the 4th and the 21st in Kiritimati.
// The phone is on one of those days or the other, so in one case it is a day off the event.
test.each([
  {
    timezone: "Pacific/Kiritimati",
    before: "Tue, 3 Nov",
    first: "Wed, 4 Nov",
    last: "Sat, 21 Nov",
    after: "Sun, 22 Nov",
  },
  {
    timezone: "Pacific/Honolulu",
    before: "Mon, 2 Nov",
    first: "Tue, 3 Nov",
    last: "Fri, 20 Nov",
    after: "Sat, 21 Nov",
  },
])(
  "the days that can be picked are the event's days in $timezone",
  async ({ timezone, before, first, last, after }) => {
    jest.useFakeTimers({ now: new Date("2026-11-20T10:30:00.000Z"), advanceTimers: true });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await renderWithI18n(<Filters galleryOpensAt="2026-11-03T10:30:00.000Z" timezone={timezone} />);
    await user.press(from());

    expect(screen.getByRole("button", { name: `${before}, can’t be picked` })).toBeDisabled();
    expect(screen.getByRole("button", { name: first })).toBeEnabled();
    expect(screen.getByRole("button", { name: last })).toBeEnabled();
    expect(screen.getByRole("button", { name: `${after}, can’t be picked` })).toBeDisabled();
  },
);

test("tints both upload-date calendar icons with a real color token for native SVG", async () => {
  await renderWithI18n(<Filters />);

  const icons = screen.getAllByTestId("phosphor-CalendarBlank");
  expect(icons).toHaveLength(2);
  for (const icon of icons) {
    expect(icon).toHaveProp("color", colorTokens.text2);
  }
});

test("Reset and Apply stay in view when large text makes the first page scroll", async () => {
  await renderWithI18n(<Filters />);
  const footer = within(screen.getByTestId("sheet-footer"));
  expect(footer.getByRole("button", { name: "Reset" })).toBeOnTheScreen();
  expect(footer.getByRole("button", { name: "Apply" })).toBeOnTheScreen();
});

test("Reset and Done stay in view under a long list of people", async () => {
  const people = Array.from({ length: 30 }, (_, i) =>
    buildParticipant({ userId: `user-${i}`, name: `Guest ${i}`, photoCount: 1 }),
  );
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderWithI18n(<Filters participants={people} />);
  await user.press(screen.getByRole("button", { name: /Added by/ }));

  const body = within(screen.getByTestId("sheet-body"));
  const footer = within(screen.getByTestId("sheet-footer"));
  expect(body.getByRole("checkbox", { name: /Guest 29/ })).toBeOnTheScreen();
  expect(footer.getByRole("button", { name: "Reset" })).toBeOnTheScreen();
  await user.press(footer.getByRole("button", { name: "Done" }));
  expect(screen.getByRole("button", { name: "Apply" })).toBeOnTheScreen();
});
