import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { buildEvent } from "../testing/fixtures";
import { EventPageHeader } from "./event-page-header";

const header = (description: string | null) => (
  <EventPageHeader
    event={buildEvent({ description })}
    people={[]}
    stage="open"
    now={new Date("2026-10-01T12:00:00Z")}
    isFull={false}
    onOpenRules={jest.fn()}
  >
    {null}
  </EventPageHeader>
);

test("shows the whole description under the event's name", async () => {
  await renderWithI18n(header("Two nights by the lake.\nBring a jacket."));
  expect(screen.getByText("Two nights by the lake.\nBring a jacket.")).not.toHaveProp("numberOfLines");
});

test("leaves no empty line when the description is only spaces", async () => {
  await renderWithI18n(header("  "));
  expect(screen.queryByText(/^\s*$/)).not.toBeOnTheScreen();
});
