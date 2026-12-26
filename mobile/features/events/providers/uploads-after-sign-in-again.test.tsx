/* eslint-disable no-restricted-syntax -- Native File/Directory APIs require constructable filesystem test doubles. */
// The real auth context, upload queue and queue storage: who still has their
// waiting photos after the login couldn't be checked and they signed in again.
import { AuthProvider, useAuth } from "@/context/auth-context";
import { signInAgain } from "@/lib/sign-in-again";
import { I18nProvider } from "@/providers/i18n-provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { addToQueue, getQueue, type UploadItem } from "../lib/upload-queue";
import { UploadQueueProvider } from "./upload-queue-provider";

const mockFiles = new Map<string, string>();
jest.mock("expo-file-system", () => {
  const uri = (parts: ({ uri: string } | string)[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri).replace(/\/+$/, "")).join("/");
  class File {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = uri(parts);
    }
    get name() {
      return this.uri.split("/").pop()!;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    write(text: string) {
      mockFiles.set(this.uri, text);
    }
    textSync() {
      return mockFiles.get(this.uri)!;
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = uri(parts) + "/";
    }
    get exists() {
      return this.list().length > 0;
    }
    create() {}
    list() {
      return [...mockFiles.keys()].filter((key) => key.startsWith(this.uri)).map((key) => new File(key));
    }
    delete() {
      this.list().forEach((file) => file.delete());
    }
  }
  return { File, Directory, Paths: { document: "file://private" } };
});
// Offline, so the photos wait instead of going.
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: {
    fetch: async () => ({ isConnected: false }),
    addEventListener: (listener: (state: object) => void) => {
      listener({ isConnected: false });
      return () => undefined;
    },
  },
}));
jest.mock("../api/upload-event-photos", () => ({ uploadEventPhotos: jest.fn() }));
jest.mock("../api/mutations", () => {
  const refresh = async () => undefined;
  return { useRefreshEventAfterUpload: () => refresh };
});

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  router: { replace: (href: unknown) => mockReplace(href), canDismiss: () => false },
  usePathname: () => "/events",
}));
let mockProfile = { id: "ada", isOnboarded: true };
jest.mock("@/lib/auth", () => ({ authService: { getUserProfile: async () => mockProfile } }));
jest.mock("@/lib/api/axios-instance", () => ({ setUnauthorizedHandler: jest.fn(), setSuspendedHandler: jest.fn() }));
jest.mock("@/lib/session-cache", () => ({
  readSessionSnapshot: () => null,
  saveSessionSnapshot: jest.fn(),
  removeSessionSnapshot: jest.fn(),
}));
jest.mock("@/lib/image-cache", () => ({ clearImageCaches: jest.fn() }));
jest.mock("@/lib/auth0", () => ({
  isAuth0Configured: () => true,
  hasValidSession: async () => true,
  getSignedInIdentity: async () => ({ sub: `auth0|${mockProfile.id}` }),
  clearLocalCredentials: async () => undefined,
  isUserCancellation: () => false,
  loginWithUniversalLogin: async () => ({ sub: `auth0|${mockProfile.id}` }),
  logoutFromAuth0: async () => undefined,
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const PHOTO = "file://private/upload-queue/ada/photo.upload";
const photo: UploadItem = {
  key: "photo",
  name: "Photo",
  uri: PHOTO,
  contentType: "image/jpeg",
  sizeBytes: 3,
  status: { kind: "waiting" },
};

test("the same person gets their waiting photos back; someone else on this phone never does", async () => {
  const client = new QueryClient();
  const { result } = await renderHook(() => useAuth(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <SafeAreaProvider initialMetrics={metrics}>
          <QueryClientProvider client={client}>
            <AuthProvider>
              <UploadQueueProvider />
              {children}
            </AuthProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </I18nProvider>
    ),
  });
  const signInAs = async (id: string) => {
    mockProfile = { id, isOnboarded: true };
    await act(async () => result.current.login());
    await waitFor(() => expect(result.current.user?.id).toBe(id));
  };
  const leave = async () => {
    await act(async () => signInAgain());
    await waitFor(() => expect(result.current.user).toBeNull());
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: "/login", params: { signedOut: "1" } });
    expect(getQueue("event-1").items).toEqual([]);
  };
  await waitFor(() => expect(result.current.user?.id).toBe("ada"));
  mockFiles.set(PHOTO, "jpg");
  await act(async () => addToQueue("event-1", [photo], async () => undefined));

  await leave();
  await signInAs("ada");
  expect(getQueue("event-1").items).toMatchObject([{ key: "photo", status: { kind: "waiting" } }]);

  await leave();
  await signInAs("ben");
  expect(getQueue("event-1").items).toEqual([]);
  expect(mockFiles.get(PHOTO)).toBe("jpg");

  // Even after the other person signs out, which deletes their own photos only.
  await act(async () => result.current.logout());
  await signInAs("ada");
  expect(getQueue("event-1").items).toMatchObject([{ key: "photo" }]);
});
