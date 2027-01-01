import "../testing/native-mocks";
import { renderWithI18n } from "@/testing/render";
import { screen, userEvent, within } from "@testing-library/react-native";
import { MaxTextScale } from "@/constants/text-scale";
import { EventFooter } from "./event-footer";

const save = { title: "Save all ↓", accessibilityLabel: "Save all photos to your phone", onPress: jest.fn() };
const invite = { title: "Invite ▸", accessibilityLabel: "Invite people", onPress: jest.fn() };

test("stopped: the open footer with a word in the shutter, which says why when pressed", async () => {
  const onPress = jest.fn();
  await renderWithI18n(
    <EventFooter
      bottomInset={0}
      kind="stopped"
      word="Full"
      accessibilityLabel="Full, no space left for photos. Free up space"
      onPress={onPress}
      save={save}
      right={invite}
    />,
  );

  expect(screen.getByText("Full")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Save all photos to your phone" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Invite people" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Add photos" })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Full, no space left for photos. Free up space" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("stopped without a right action keeps Save all and the word only", async () => {
  await renderWithI18n(
    <EventFooter
      bottomInset={0}
      kind="stopped"
      word="Full"
      accessibilityLabel="Full, no space left for photos"
      onPress={jest.fn()}
      save={save}
    />,
  );

  expect(screen.getAllByRole("button")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Full, no space left for photos" })).toBeEnabled();
});

const shutter = { kind: "shutter", addPhotosLabel: "Add photos", busy: false, onAddPhotos: jest.fn() } as const;
const goes = { title: "Invite", accessibilityLabel: "Invite people", onPress: jest.fn(), forward: true };

test("beside the round button the text stops growing, or the three would overlap", async () => {
  await renderWithI18n(<EventFooter bottomInset={0} {...shutter} save={save} right={goes} />);
  for (const words of [save.title, "Invite"]) {
    expect(screen.getByText(words)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bar);
  }
  // The drawn arrow takes its size from an empty letter, which has to stop with the word.
  const arrow = within(screen.getByTestId("arrow-forward", { includeHiddenElements: true }));
  expect(arrow.getByText("\u00a0", { normalizer: (text) => text, includeHiddenElements: true })).toHaveProp(
    "maxFontSizeMultiplier",
    MaxTextScale.bar,
  );
});

test("an action alone in the footer grows as far as any button", async () => {
  await renderWithI18n(<EventFooter bottomInset={0} kind="viewer" save={save} />);
  expect(screen.getByText(save.title)).toHaveProp("maxFontSizeMultiplier", MaxTextScale.button);
});
