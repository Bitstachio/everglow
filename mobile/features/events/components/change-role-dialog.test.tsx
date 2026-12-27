import { MaxTextScale } from "@/constants/text-scale";
import { renderWithI18n } from "@/testing/render";
import { renderInSheet } from "@/testing/render-in-sheet";
import { screen, userEvent } from "@testing-library/react-native";
import { ChangeRoleDialog } from "./change-role-dialog";

test("names whose role it is in edge print; the sheet carries the title", async () => {
  await renderWithI18n(
    <ChangeRoleDialog
      name="Leila Haddad"
      username="leila.h"
      current="PARTICIPANT"
      selected="PARTICIPANT"
      onSelect={jest.fn()}
      onSave={jest.fn()}
    />,
  );

  expect(screen.getByText("Leila Haddad · @leila.h")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.dialogEdge);
  expect(screen.queryByRole("header")).not.toBeOnTheScreen();
});

test("lists the three roles and saves a new one", async () => {
  const onSelect = jest.fn();
  const onSave = jest.fn();
  await renderWithI18n(
    <ChangeRoleDialog
      name="Leila Haddad"
      username="leila.h"
      current="PARTICIPANT"
      selected="VIEWER"
      onSelect={onSelect}
      onSave={onSave}
    />,
  );

  const user = userEvent.setup();
  await user.press(screen.getByRole("radio", { name: /Organizer/ }));
  expect(onSelect).toHaveBeenCalledWith("ORGANIZER");

  await user.press(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("save stays off while the role is unchanged", async () => {
  await renderWithI18n(
    <ChangeRoleDialog
      name="Leila Haddad"
      username="leila.h"
      current="PARTICIPANT"
      selected="PARTICIPANT"
      onSelect={jest.fn()}
      onSave={jest.fn()}
    />,
  );

  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("promoting someone puts the warning on the Organizer option, so Save confirms", async () => {
  const onSave = jest.fn();
  await renderWithI18n(
    <ChangeRoleDialog
      name="Leila Haddad"
      username="leila.h"
      current="PARTICIPANT"
      selected="ORGANIZER"
      onSelect={jest.fn()}
      onSave={onSave}
    />,
  );

  expect(
    screen.getByRole("radio", {
      name: "Organizer. Invites, changes roles, removes people, and can delete the whole event",
    }),
  ).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("an organizer already has the role, so their Organizer option reads as usual", async () => {
  await renderWithI18n(
    <ChangeRoleDialog
      name="Sam Rivera"
      username="sam"
      current="ORGANIZER"
      selected="ORGANIZER"
      onSelect={jest.fn()}
      onSave={jest.fn()}
    />,
  );

  expect(
    screen.getByRole("radio", { name: "Organizer. Invites, changes roles, removes people, deletes any photo" }),
  ).toBeOnTheScreen();
});

test("in a sheet, Save stays in view while the roles scroll", async () => {
  const { body, footer } = await renderInSheet(
    <ChangeRoleDialog
      name="Leila Haddad"
      username="leila.h"
      current="PARTICIPANT"
      selected="VIEWER"
      onSelect={jest.fn()}
      onSave={jest.fn()}
    />,
  );

  expect(footer.getByRole("button", { name: "Save" })).toBeEnabled();
  expect(body.getAllByRole("radio")).toHaveLength(3);
  expect(body.queryByRole("button")).toBeNull();
});
