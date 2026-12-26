import { MaxTextScale } from "@/constants/text-scale";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { EventHeader } from "./event-header";

const hidden = { includeHiddenElements: true };
const signed = (signature: string, upload = "upload-1") =>
  `https://bucket.example.com/event-covers/event-1/${upload}?X-Amz-Signature=${signature}`;
const header = (uri: string | null) => <EventHeader eventId="event-1" uri={uri} title="Lake" sub="Open" />;
const shownLink = () => screen.getByTestId("event-cover-image", hidden).props.source[0]?.uri;

test("the cover keeps the link it loaded with, until it fails", async () => {
  await render(header(signed("first")));
  await screen.rerender(header(signed("second")));
  expect(shownLink()).toBe(signed("first"));

  await fireEvent(screen.getByTestId("event-cover-image", hidden), "error", { nativeEvent: { error: "expired" } });
  expect(shownLink()).toBe(signed("second"));
});

test("a new cover shows at once, and a removed one goes", async () => {
  await render(header(signed("first")));
  await screen.rerender(header(signed("second", "upload-2")));
  expect(shownLink()).toBe(signed("second", "upload-2"));

  await screen.rerender(header(null));
  expect(screen.queryByTestId("event-cover-image", hidden)).toBeNull();
});

test("the line under the name wraps instead of being cut", async () => {
  await render(<EventHeader eventId="event-1" uri={null} title="Garden wedding" sub="until Tue, 7 Jul" />);

  expect(screen.getByText("until Tue, 7 Jul")).not.toHaveProp("numberOfLines");
});

test("with the largest text a usual word of the name stays whole", async () => {
  await render(header(null));

  expect(screen.getByText("Lake")).toHaveProp("maxFontSizeMultiplier", MaxTextScale.bigName);
});
