import { render, screen } from "@testing-library/react-native";
import { EventHeader } from "./event-header";

test("the line under the name is never cut: its end says whose time it is", async () => {
  await render(
    <EventHeader eventId="event-1" uri={null} title="Garden wedding" sub="Until Tue, 7 Jul, 23:59 Buenos Aires time" />,
  );

  expect(screen.getByText("Until Tue, 7 Jul, 23:59 Buenos Aires time")).not.toHaveProp("numberOfLines");
});
