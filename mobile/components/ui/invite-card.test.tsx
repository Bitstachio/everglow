import { MaxTextScale } from "@/constants/text-scale";
import { fireEvent, render, screen, userEvent, within } from "@testing-library/react-native";
import { Text } from "react-native";
import { InviteCard, InviteCardBack } from "./invite-card";
import { PaperButton } from "./lab-paper";

// The pencil arrow renders already drawn, so no animation runs outside act().
jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));

test("reads as one summary and prints the filled-in fields", async () => {
  await render(
    <InviteCard
      fields={[{ label: "Name", value: "Sam & Jo’s wedding" }]}
      options={[{ label: "Participant", checked: true }]}
      accessibilityLabel="Invite to Sam and Jo’s wedding"
    />,
  );
  expect(screen.getByLabelText("Invite to Sam and Jo’s wedding")).toBeOnTheScreen();
  expect(screen.getByText("Sam & Jo’s wedding")).toBeOnTheScreen();
  expect(screen.getByText("Participant")).toBeOnTheScreen();
});

test("a sealed envelope leaves its fields blank", async () => {
  await render(<InviteCard fields={[{ label: "Name" }]} accessibilityLabel="Invite" />);
  expect(screen.getByText("Name")).toBeOnTheScreen();
});

test("the note's arrow follows the ticked box", async () => {
  const invite = (adds: boolean) => (
    <InviteCard
      fields={[{ label: "Name", value: "Test" }]}
      options={[
        { label: "Participant", checked: adds, onPress: jest.fn() },
        { label: "Viewer", checked: !adds, onPress: jest.fn() },
      ]}
      note="a note"
      accessibilityLabel="Invite"
    />
  );
  const { rerender } = await render(invite(true));
  const layoutAt = (x: number) => ({ nativeEvent: { layout: { x, y: 0, width: 120, height: 44 } } });
  await fireEvent(screen.getByRole("radio", { name: "Participant" }), "layout", layoutAt(0));
  await fireEvent(screen.getByRole("radio", { name: "Viewer" }), "layout", layoutAt(136));
  expect(screen.getByTestId("invite-note", { includeHiddenElements: true })).toHaveStyle({ marginLeft: 0 });

  // Ticking the other box moves no box, so no new layout comes: the arrow must still move.
  await rerender(invite(false));
  expect(screen.getByTestId("invite-note", { includeHiddenElements: true })).toHaveStyle({ marginLeft: 136 });
});

test("a printed action at the foot of the paper is a button", async () => {
  const onPress = jest.fn();
  await render(
    <InviteCard
      fields={[{ label: "Name", value: "Test" }]}
      action={<PaperButton title="Reset an invite" onPress={onPress} />}
      accessibilityLabel="Invite"
    />,
  );
  await userEvent.setup().press(screen.getByRole("button", { name: "Reset an invite" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("the back of a sealed envelope is one labelled element with its seal and nothing written on it", async () => {
  await render(<InviteCardBack stamp={<Text>Sealed</Text>} accessibilityLabel="A sealed invite" />);
  expect(screen.getByLabelText("A sealed invite")).toBeOnTheScreen();
  expect(screen.getByText("Sealed", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByText("Name")).not.toBeOnTheScreen();
});

test("a returned invite's stamp sits in the middle, undimmed, outside the dimmed paper", async () => {
  await render(
    <InviteCard
      fields={[{ label: "Name", value: "Test" }]}
      stamp={<Text>Closed</Text>}
      stampAt="middle"
      dimmed
      accessibilityLabel="Invite"
    />,
  );
  const middle = screen.getByTestId("invite-stamp-middle");
  expect(within(middle).getByText("Closed")).toBeOnTheScreen();
  expect(middle).not.toHaveProp("className", expect.stringContaining("opacity"));
  expect(within(middle).queryByLabelText("Invite")).not.toBeOnTheScreen();
});

test("the rows end above a stamp in the corner, however long they are", async () => {
  await render(
    <InviteCard
      fields={[{ label: "Photos until", value: "Tue, 17 Nov" }]}
      stamp={<Text>Invited</Text>}
      accessibilityLabel="Invite"
    />,
  );
  // A spacing step is 3.5pt. The stamp is 96pt high and its margin (bottom-6) 21pt.
  const paddings = screen.container
    .queryAll((node) => typeof node.props.className === "string")
    .map((node) => Number(/(?:^| )pb-(\d+)/.exec(node.props.className as string)?.[1] ?? 0) * 3.5);
  expect(Math.max(...paddings)).toBeGreaterThan(96 + 21);
});

test("with the largest text the words on the invite's rows and boxes stay whole", async () => {
  await render(
    <InviteCard
      fields={[
        { label: "Event", value: "Weekend", lead: true },
        { label: "Date", value: "Sat, 7 Nov" },
      ]}
      options={[
        { label: "Participant", checked: true },
        { label: "Viewer", checked: false },
      ]}
      accessibilityLabel="Invite"
    />,
  );
  for (const box of ["Participant", "Viewer"]) {
    expect(screen.getByText(box)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  }
  expect(screen.getByText("Weekend")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bigName);
  expect(screen.getByText("Date")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  expect(screen.getByText("Sat, 7 Nov")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
});
