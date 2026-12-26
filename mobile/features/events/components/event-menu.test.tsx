import "../testing/native-mocks";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { EventMenu } from "./event-menu";

const handlers = () => ({
  onOpenPeopleList: jest.fn(),
  onOpenSettings: jest.fn(),
  onCut: jest.fn(),
  onReportEvent: jest.fn(),
  onLeave: jest.fn(),
});

test("an organizer runs the roll from the menu", async () => {
  const on = handlers();
  await renderWithI18n(<EventMenu role="organizer" canOpenSettings canCut {...on} />);

  expect(screen.getByRole("button", { name: "Event settings" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Leave the event" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: /Reports/ })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Report this event" })).not.toBeOnTheScreen();

  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Event settings" }));
  await user.press(screen.getByRole("button", { name: "End now" }));
  expect(on.onOpenSettings).toHaveBeenCalledTimes(1);
  expect(on.onCut).toHaveBeenCalledTimes(1);
});

test.each(["organizer", "participant"] as const)("Leave works for a %s, so it isn't gray", async (role) => {
  await renderWithI18n(<EventMenu role={role} canOpenSettings canCut {...handlers()} />);
  expect(screen.getByText("Leave the event")).toHaveProp("className", expect.not.stringContaining("text-edge"));
});

test("Delete is red once it can be used, and gray while it has to wait", async () => {
  const menu = (deleteWaits: ComponentProps<typeof EventMenu>["deleteWaits"]) => (
    <EventMenu
      role="organizer"
      canOpenSettings
      canCut={false}
      canDelete
      deleteWaits={deleteWaits}
      onDelete={jest.fn()}
      {...handlers()}
    />
  );
  await renderWithI18n(menu(null));
  expect(screen.getByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-pencil"));

  for (const waits of [
    { reason: "Under review", opensReports: false, needsYou: false },
    { reason: "1 report to check", opensReports: true, needsYou: true },
  ]) {
    await renderWithI18n(menu(waits));
    expect(screen.getByText("Delete the event")).toHaveProp("className", expect.stringContaining("text-edge"));
  }
});

test("an organizer's menu leaves out invite and People, which the footer and band already open", async () => {
  await renderWithI18n(<EventMenu role="organizer" canOpenSettings canCut {...handlers()} />);

  expect(screen.queryByRole("button", { name: "Invite" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "People" })).not.toBeOnTheScreen();
  expect(screen.getAllByRole("button").map((row) => row.props.accessibilityLabel)).toEqual([
    "Event settings",
    "End now",
    "Leave the event",
  ]);
});

test("a closed roll has no band, so its organizer finds People in the menu", async () => {
  const on = handlers();
  await renderWithI18n(<EventMenu role="organizer" canOpenSettings canCut={false} peopleOnScreen={false} {...on} />);

  await userEvent.setup().press(screen.getByRole("button", { name: "People" }));
  expect(on.onOpenPeopleList).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Send the invite" })).not.toBeOnTheScreen();
});

test("an organizer who can review reports sees how many wait", async () => {
  const onOpen = jest.fn();
  await renderWithI18n(
    <EventMenu role="organizer" canOpenSettings canCut reports={{ toCheck: 2, onOpen }} {...handlers()} />,
  );

  await userEvent.setup().press(screen.getByRole("button", { name: "Reports · 2 to check" }));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

test("with nothing to check the row just says Reports", async () => {
  await renderWithI18n(
    <EventMenu role="organizer" canOpenSettings canCut reports={{ toCheck: 0, onOpen: jest.fn() }} {...handlers()} />,
  );
  expect(screen.getByRole("button", { name: "Reports" })).toBeOnTheScreen();
});

test("settings and cut leave the menu when they don't apply", async () => {
  await renderWithI18n(<EventMenu role="organizer" canOpenSettings={false} canCut={false} {...handlers()} />);
  expect(screen.queryByRole("button", { name: "Event settings" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "End now" })).not.toBeOnTheScreen();
});

test("a closed roll's organizer deletes it in Cut's place", async () => {
  const onDelete = jest.fn();
  await renderWithI18n(
    <EventMenu role="organizer" canOpenSettings canCut={false} canDelete onDelete={onDelete} {...handlers()} />,
  );

  expect(screen.queryByRole("button", { name: "End now" })).not.toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Leave the event" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Delete the event" }));
  expect(onDelete).toHaveBeenCalledTimes(1);
});

test("Leave goes when it can't apply", async () => {
  await renderWithI18n(
    <EventMenu
      role="organizer"
      canOpenSettings
      canCut={false}
      canDelete
      canLeave={false}
      onDelete={jest.fn()}
      {...handlers()}
    />,
  );
  expect(screen.getByRole("button", { name: "Delete the event" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
});

test("an open roll alone still offers Cut without Leave", async () => {
  await renderWithI18n(<EventMenu role="organizer" canOpenSettings canCut canLeave={false} {...handlers()} />);

  expect(screen.getByRole("button", { name: "End now" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Leave the event" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Delete the event" })).not.toBeOnTheScreen();
});

test("a participant gets People, a report and leave", async () => {
  const on = handlers();
  await renderWithI18n(<EventMenu role="participant" canOpenSettings={false} canCut={false} {...on} />);

  expect(screen.getByRole("button", { name: "People" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Leave the event" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Send the invite" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Event settings" })).not.toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "End now" })).not.toBeOnTheScreen();

  await userEvent.setup().press(screen.getByRole("button", { name: "Report this event" }));
  expect(on.onReportEvent).toHaveBeenCalledTimes(1);
});
