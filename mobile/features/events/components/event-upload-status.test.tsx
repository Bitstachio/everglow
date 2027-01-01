import { renderWithI18n } from "@/testing/render";
import { screen } from "@testing-library/react-native";
import { summarizeQueue } from "../lib/upload-queue-view";
import type { UploadItem } from "../lib/upload-queue";
import { EventUploadStatus } from "./event-upload-status";

const lost: UploadItem = {
  key: "a",
  name: "a",
  uri: "file://a.jpg",
  contentType: "image/jpeg",
  sizeBytes: 1,
  status: { kind: "failed", reason: "connection" },
};

test.each([
  [true, "1 didn’t upload · offline"],
  // Everglow or the login didn't answer: the network isn't to blame.
  [false, "1 didn’t upload"],
])("a photo that got no answer, with the phone offline: %s", async (offline, text) => {
  const queue = summarizeQueue({ items: [lost], running: false, closed: null });
  await renderWithI18n(
    <EventUploadStatus queue={queue} offline={offline} ended={false} bottom={0} onOpen={jest.fn()} />,
  );
  expect(screen.getByText(text)).toBeOnTheScreen();
});

test.each([
  [false, "1 didn’t upload · event closed"],
  [true, "1 didn’t upload · event ended"],
])("a photo that was too late, with the event ended early: %s", async (ended, text) => {
  const late: UploadItem = { ...lost, status: { kind: "failed", reason: "closed" } };
  const queue = summarizeQueue({ items: [late], running: false, closed: null });
  await renderWithI18n(<EventUploadStatus queue={queue} offline={false} ended={ended} bottom={0} onOpen={jest.fn()} />);
  expect(screen.getByText(text)).toBeOnTheScreen();
});
