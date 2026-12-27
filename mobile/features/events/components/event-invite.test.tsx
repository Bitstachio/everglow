import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { Text } from "react-native";
import { EventInvite } from "./event-invite";

// The pencil note's arrow renders already drawn, so no animation runs outside act().
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

const roll = {
  title: "Nadia turns 30",
  startsAt: "Sat, 7 Nov",
  pickUpBy: "Sat, 14 Nov",
  accessibilityLabel: "Participant invite for Nadia turns 30",
};

test("fills the envelope in with the roll", async () => {
  await renderWithI18n(<EventInvite {...roll} from="Ada Lovelace" admits="participant" code={<Text>QR</Text>} />);

  expect(screen.getByLabelText("Participant invite for Nadia turns 30")).toBeOnTheScreen();
  expect(screen.getByText("Nadia turns 30")).toBeOnTheScreen();
  expect(screen.getByText("Ada Lovelace")).toBeOnTheScreen();
  expect(screen.getByText("Sat, 7 Nov")).toBeOnTheScreen();
  expect(screen.getByText("Sat, 14 Nov")).toBeOnTheScreen();
  expect(screen.getByText("QR")).toBeOnTheScreen();
});

test("leaves From and Photos until off when no one filled them in", async () => {
  await renderWithI18n(<EventInvite {...roll} pickUpBy={undefined} />);

  expect(screen.getByText("Date")).toBeOnTheScreen();
  expect(screen.queryByText("From")).not.toBeOnTheScreen();
  expect(screen.queryByText("Photos until")).not.toBeOnTheScreen();
});

test.each(["participant", "viewer"] as const)("an open %s envelope prints nothing by its code", async (admits) => {
  await renderWithI18n(<EventInvite {...roll} admits={admits} code={<Text>QR</Text>} />);
  expect(screen.getByText("QR")).toBeOnTheScreen();
  expect(screen.queryByText(/admits/i)).not.toBeOnTheScreen();
});

test("a sealed envelope keeps the roll and the code to itself", async () => {
  await renderWithI18n(<EventInvite {...roll} admits="participant" sealed code={<Text>QR</Text>} />);

  expect(screen.queryByText("Nadia turns 30")).not.toBeOnTheScreen();
  expect(screen.queryByText("Sat, 7 Nov")).not.toBeOnTheScreen();
  expect(screen.queryByText("QR")).not.toBeOnTheScreen();
});

test("puts a stamp over the corner", async () => {
  await renderWithI18n(<EventInvite {...roll} stamp={<Text>Loaded</Text>} />);
  expect(screen.getByText("Loaded")).toBeOnTheScreen();
});

test("with onSelect the boxes are radio buttons that pick the envelope", async () => {
  const onSelect = jest.fn();
  await renderWithI18n(<EventInvite {...roll} admits="participant" note="they add photos too" onSelect={onSelect} />);

  expect(screen.getByRole("radio", { name: "Participant", checked: true })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("radio", { name: "Viewer", checked: false }));
  expect(onSelect).toHaveBeenCalledWith("viewer");
  expect(screen.getByText("they add photos too", { includeHiddenElements: true })).toBeOnTheScreen();
});

test("without onSelect, or sealed, there are no boxes", async () => {
  const { rerender } = await renderWithI18n(<EventInvite {...roll} admits="participant" />);
  expect(screen.queryByText("Participant")).not.toBeOnTheScreen();

  await rerender(<EventInvite {...roll} admits="participant" sealed note="they add photos too" onSelect={jest.fn()} />);
  expect(screen.queryByRole("radio")).not.toBeOnTheScreen();
  expect(screen.queryByText("they add photos too", { includeHiddenElements: true })).not.toBeOnTheScreen();
});

test.each([
  { where: "an organizer's own invite", leadName: false },
  { where: "an invite someone opens", leadName: true },
])("$where has room for a long event name and a long host name", async ({ leadName }) => {
  const title = "Sofia & Jonas’ wedding weekend in Lisbon and Sintra";
  await renderWithI18n(
    <EventInvite {...roll} title={title} from="Alexandria Montgomery-Fitzgerald" leadName={leadName} />,
  );
  expect(screen.getByText(title)).toHaveProp("numberOfLines", 3);
  expect(screen.getByText("Alexandria Montgomery-Fitzgerald")).toHaveProp("numberOfLines", 2);
});
