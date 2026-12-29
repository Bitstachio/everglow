import type { PhotoMenuSheetProps } from "@/hooks/use-pick-photo";
import { act, screen, userEvent } from "@testing-library/react-native";

/** Chooses in the open photo menu of a hook, says yes when it asks, and lets the sheet go. */
export const chooseInPhotoMenu = async (menu: () => PhotoMenuSheetProps, label: string) => {
  const option = menu().options.find((candidate) => candidate.label === label);
  if (!menu().visible || !option) throw new Error(`No "${label}" in the photo menu`);
  await act(async () => menu().onChoose(option));
  const { asking } = menu();
  if (asking) await act(async () => menu().onChoose(asking));
  await act(async () => menu().onClosed());
};

/** The same on a screen. iOS says that the sheet has gone, which is when the choice runs. */
export const pressInPhotoMenu = async (label: string) => {
  const user = userEvent.setup();
  const { onDismiss } = (await screen.findByTestId("photo-menu")).props as { onDismiss: () => void };
  await user.press(screen.getByRole("button", { name: label }));
  if (screen.queryByRole("button", { name: "Cancel" })) {
    await user.press(screen.getByRole("button", { name: label }));
  }
  await act(async () => onDismiss());
};
