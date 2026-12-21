import { render, screen } from "@testing-library/react-native";
import { EventHeader } from "./event-header";

test("the line under the name wraps instead of being cut", async () => {
  await render(
    <EventHeader eventId="event-1" uri={null} title="Garden wedding" sub="until Tue, 7 Jul" />,
  );

  expect(screen.getByText("until Tue, 7 Jul")).not.toHaveProp("numberOfLines");
});
