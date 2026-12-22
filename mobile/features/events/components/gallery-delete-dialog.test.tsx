import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { GalleryDeleteDialog } from "./gallery-delete-dialog";

const open = (count: number) =>
  renderWithI18n(<GalleryDeleteDialog count={count} onConfirm={jest.fn()} onCancel={jest.fn()} />);

test("the buttons speak of one photo as it", async () => {
  await open(1);
  expect(screen.getByRole("header", { name: "Delete this photo for everyone?" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Delete it" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Keep it" })).toBeOnTheScreen();
});

test("the buttons speak of several photos as them", async () => {
  await open(3);
  expect(screen.getByRole("header", { name: "Delete 3 photos for everyone?" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Delete them" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Keep them" })).toBeOnTheScreen();
});
