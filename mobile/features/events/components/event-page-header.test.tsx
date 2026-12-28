import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { buildEvent } from "../testing/fixtures";
import { EventPageHeader } from "./event-page-header";

const now = new Date("2026-10-01T12:00:00Z");

const header = (description: string | null) => (
  <EventPageHeader
    event={buildEvent({ description })}
    people={[]}
    stage="open"
    now={now}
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

test.each<[string, string, ComponentProps<typeof EventPageHeader>["stage"], RegExp | null]>([
  ["without photos, says nothing of photos that are kept", "0", "empty", null],
  ["with photos, says until when they are kept", "2048", "open", /^Photos kept until /],
  ["and was suspended, only says until when", "0", "suspended", /^until /],
])("an event that ended %s", async (_, storageBytes, stage, says) => {
  const event = buildEvent({
    deactivatedAt: "2026-09-30T18:40:00.000Z",
    galleryClosesAt: "2026-10-01T23:59:59.999Z",
    usage: { members: 3, storageBytes },
  });
  await renderWithI18n(
    <EventPageHeader event={event} people={[]} stage={stage} now={now} isFull={false} onOpenRules={jest.fn()}>
      {null}
    </EventPageHeader>,
  );

  if (says) expect(screen.getByText(says)).toBeOnTheScreen();
  else expect(screen.queryByText(/until/)).not.toBeOnTheScreen();
});
