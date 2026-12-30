import { I18nProvider } from "@/providers/i18n-provider";
import { render, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { UploadQueueProvider } from "./upload-queue-provider";

let mockDropped: ((dropped: { eventId: string; count: number }) => void) | null = null;
const mockActivate = jest.fn();
jest.mock("../lib/upload-queue", () => ({
  activateUploadQueues: (...args: unknown[]) => mockActivate(...args),
  onPhotosDropped: (listener: (dropped: { eventId: string; count: number }) => void) => {
    mockDropped = listener;
    return () => {
      mockDropped = null;
    };
  },
}));
const mockTakeCutOffPick = jest.fn((_userId: string) => false);
jest.mock("../lib/upload-queue-storage", () => ({ takeCutOffPick: (userId: string) => mockTakeCutOffPick(userId) }));
jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
jest.mock("../api/mutations", () => ({ useRefreshEventAfterUpload: () => jest.fn() }));

test("says how many photos an event stopped taking, wherever the person is", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const { unmount } = await render(
    <I18nProvider>
      <UploadQueueProvider />
    </I18nProvider>,
  );

  await waitFor(() => expect(mockActivate).toHaveBeenCalledWith("user-1", expect.any(Function)));
  mockDropped?.({ eventId: "event-1", count: 3 });

  expect(alert).toHaveBeenCalledWith(
    "Photos not added",
    "You can’t add photos to this event anymore, so 3 photos weren’t added. They’re still in your Photos.",
  );
  await unmount();
  expect(mockDropped).toBeNull();
});

test("says that nothing was added when the app was closed behind the picker", async () => {
  mockTakeCutOffPick.mockReturnValueOnce(true);
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  alert.mockClear();
  await render(
    <I18nProvider>
      <UploadQueueProvider />
    </I18nProvider>,
  );

  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(mockTakeCutOffPick).toHaveBeenCalledWith("user-1");
  expect(alert).toHaveBeenCalledWith(
    "Photos not added",
    "Everglow closed while you were choosing photos, so none were added. Open the event and choose them again.",
  );
});
