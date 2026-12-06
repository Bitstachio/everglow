import { renderWithI18n } from "@/testing/render";
import { render, screen } from "@testing-library/react-native";
import { Trans, useTranslation } from "react-i18next";
import { Display, DISPLAY_TAGS, Wordmark } from "./display";

test("renders a screen title as a header, with its dim second line", async () => {
  await render(<Display dim="are in use.">Both events</Display>);
  expect(screen.getByRole("header")).toHaveTextContent("Both events\nare in use.");
  expect(screen.getByText("are in use.")).toHaveProp("className", expect.stringContaining("text-text-2"));
});

const DeleteTitle = () => {
  const { t } = useTranslation("you");
  return (
    <Display>
      <Trans t={t} i18nKey="delete.title" components={DISPLAY_TAGS} />
    </Display>
  );
};

test("a title kept in one string dims the part inside its dim tag", async () => {
  await renderWithI18n(<DeleteTitle />);
  expect(screen.getByRole("header")).toHaveTextContent("Delete your account?");
  expect(screen.getByText("account?")).toHaveProp("className", expect.stringContaining("text-text-2"));
});

test("a roll name on Home is not a header", async () => {
  await render(<Display variant="roll">Nadia turns 30</Display>);
  expect(screen.queryByRole("header")).not.toBeOnTheScreen();
  expect(screen.getByText("Nadia turns 30")).toHaveProp("className", expect.stringContaining("text-title-roll"));
});

test("the wordmark is the name alone", async () => {
  await render(<Wordmark />);
  expect(screen.getByRole("header")).toHaveTextContent("Everglow");
});
