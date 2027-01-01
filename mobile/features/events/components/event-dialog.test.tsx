import type { ComponentProps } from "react";
import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { buildEvent } from "../testing/fixtures";
import { EventDialog } from "./event-dialog";

type Props = ComponentProps<typeof EventDialog>;

const MB = 1024 ** 2;

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const open = (props: Pick<Props, "sheet"> & Partial<Props>) =>
  renderWithI18n(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <EventDialog
        event={buildEvent()}
        role="organizer"
        organizer={null}
        menu={{} as Props["menu"]}
        leave={{} as Props["leave"]}
        deleteEvent={{} as Props["deleteEvent"]}
        room={null}
        closedSending={null}
        onOpenPeople={jest.fn()}
        onSelectToFreeUp={jest.fn()}
        onSendWhatFits={jest.fn()}
        onPickAgain={jest.fn()}
        onDismissClosed={jest.fn()}
        onClose={jest.fn()}
        onClosed={jest.fn()}
        {...props}
      />
    </SafeAreaProvider>,
  );
const openRoom = (fits: number, wanted: number, asker: Partial<Props> = {}) =>
  open({ sheet: "room", room: { fits: Array.from({ length: fits }), wanted, leftBytes: 40 * MB }, ...asker });

describe("when the picked photos don't all fit", () => {
  const askers: [string, Partial<Props>, string][] = [
    ["an organizer", { role: "organizer" }, "or delete some photos first."],
    ["a participant", { role: "participant", organizer: "Ada" }, "or ask Ada to delete some photos."],
    ["a participant with nobody to name", { role: "participant" }, "or ask an organizer to delete some photos."],
  ];

  test.each(askers)("offers %s to send the one that does", async (_, asker, rest) => {
    await openRoom(1, 3, asker);
    expect(screen.getByRole("header", { name: "Only space for 1 of 3." })).toBeOnTheScreen();
    expect(screen.getByText(`The event has 40 MB left. Add the smallest now, ${rest}`)).toBeOnTheScreen();
  });

  test.each(askers)("offers %s to send the ones that do", async (_, asker, rest) => {
    await openRoom(2, 3, asker);
    expect(screen.getByText(`The event has 40 MB left. Add the 2 smallest now, ${rest}`)).toBeOnTheScreen();
  });

  test.each([
    [1, "No space for this photo."],
    [3, "No space for these."],
  ])("says there is no space for %i", async (wanted, title) => {
    await openRoom(0, wanted);
    expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  });
});

test.each([
  [1, "1 photo didn’t upload.", "The event closed before it was uploaded. Photos are deleted when an event closes."],
  [
    3,
    "3 photos didn’t upload.",
    "The event closed before they were uploaded. Photos are deleted when an event closes.",
  ],
])("says %i didn't go before the event closed", async (count, title, body) => {
  await open({ sheet: "closedSending", closedSending: { count, at: "2026-10-01T10:00:00.000Z", landed: 0 } });
  expect(screen.getByRole("header", { name: title })).toBeOnTheScreen();
  expect(screen.getByText(body)).toBeOnTheScreen();
});

test.each([
  [0, "The event ended before they were uploaded."],
  [1, "The event ended while they were uploading."],
])("says photos didn't go before an organizer ended the event (%i did)", async (landed, body) => {
  await open({
    event: buildEvent({ deactivatedAt: "2026-10-01T10:00:00.000Z" }),
    sheet: "closedSending",
    closedSending: { count: 3, at: "2026-10-01T10:00:00.000Z", landed },
  });
  expect(screen.getByText("Ended early")).toBeOnTheScreen();
  expect(screen.getByText(body)).toBeOnTheScreen();
});
