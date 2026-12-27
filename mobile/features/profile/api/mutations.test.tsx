import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";
import { createApiError, createConnectionError } from "@/lib/api/errors";
import { profileKeys } from "./keys";
import {
  useIsChangingAvatar,
  useRemoveAvatarMutation,
  useSetAvatarMutation,
  useUpdateProfileMutation,
} from "./mutations";

const mockCreateUploadUrl = jest.fn();
const mockConfirm = jest.fn();
const mockRemove = jest.fn();
const mockFindMe = jest.fn();
const mockUpdateUser = jest.fn();
const mockRefreshProfile = jest.fn();
const mockUpdateMe = jest.fn();
const mockPrepare = jest.fn();
let mockFileSize = 2048;

const user = {
  id: "user-1",
  isOnboarded: true,
  details: { name: "Ada", username: "ada", avatarUrl: "https://bucket.example.com/avatars/user-1/old?sig=a" },
};

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user, updateUser: mockUpdateUser, refreshProfile: mockRefreshProfile }),
}));
jest.mock("@/lib/api/generated", () => ({
  usersControllerCreateAvatarUploadUrl: (...args: unknown[]) => mockCreateUploadUrl(...args),
  usersControllerConfirmAvatarUpload: (...args: unknown[]) => mockConfirm(...args),
  usersControllerRemoveAvatar: (...args: unknown[]) => mockRemove(...args),
  usersControllerUpdateMe: (...args: unknown[]) => mockUpdateMe(...args),
  usersControllerFindMe: (...args: unknown[]) => mockFindMe(...args),
}));
jest.mock("@/lib/api/generated/@tanstack/react-query.gen", () => ({
  usersControllerFindMeQueryKey: () => [{ _id: "usersControllerFindMe" }],
}));
jest.mock("../lib/avatar-image", () => ({ prepareAvatarImage: (...args: unknown[]) => mockPrepare(...args) }));
// The byte handling is covered by upload-file's own tests; here only the mint matters.
jest.mock("@/lib/api/upload-file", () => ({
  uploadFile: async ({ contentType, mint }: { contentType: string; mint: (file: unknown) => Promise<unknown> }) =>
    mint({ contentType, sizeBytes: mockFileSize }),
}));

const image = { uri: "file://avatar.jpg", contentType: "image/jpeg" as const };
const framed = {
  photo: { uri: "file://IMG_0001.HEIC", width: 3024, height: 4032 },
  crop: { originX: 0, originY: 504, width: 3024, height: 3024 },
};
const updatedUser = { ...user, details: { ...user.details, avatarUrl: "https://bucket.example.com/new?sig=b" } };
const mintResponse = (uploadId: string) => ({
  data: { data: { uploadId, uploadUrl: `https://upload.example.com/${uploadId}`, expiresAt: "2030-01-01T00:00:00Z" } },
});

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockFileSize = 2048;
  mockPrepare.mockResolvedValue(image);
  mockCreateUploadUrl.mockImplementation(async () => mintResponse(`upload-${mockCreateUploadUrl.mock.calls.length}`));
  mockConfirm.mockResolvedValue({ data: { data: updatedUser } });
});

test("mints for the prepared file, confirms, and stores the returned user", async () => {
  const { client, wrapper } = setup();
  const { result } = await renderHook(() => useSetAvatarMutation(), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync(framed)).resolves.toEqual(updatedUser);
  });

  expect(mockPrepare).toHaveBeenCalledWith(framed.photo, framed.crop);
  expect(mockCreateUploadUrl).toHaveBeenCalledWith({
    body: { contentType: "image/jpeg", sizeBytes: 2048 },
    throwOnError: true,
  });
  expect(mockConfirm).toHaveBeenCalledWith({ body: { uploadId: "upload-1" }, throwOnError: true });
  expect(mockUpdateUser).toHaveBeenCalledWith(updatedUser);
  expect(client.getQueryData(profileKeys.me())).toEqual(updatedUser);
});

test.each(["IMAGE_UPLOAD_EXPIRED", "IMAGE_UPLOAD_REJECTED"])(
  "starts over with a new upload URL after %s",
  async (code) => {
    mockConfirm.mockRejectedValueOnce(createApiError("gone", { status: 422, code }));
    const { wrapper } = setup();
    const { result } = await renderHook(() => useSetAvatarMutation(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync(framed)).resolves.toEqual(updatedUser);
    });

    expect(mockCreateUploadUrl).toHaveBeenCalledTimes(2);
    expect(mockConfirm).toHaveBeenLastCalledWith({ body: { uploadId: "upload-2" }, throwOnError: true });
  },
);

test("gives up after starting over once", async () => {
  mockConfirm.mockRejectedValue(createApiError("gone", { status: 422, code: "IMAGE_UPLOAD_EXPIRED" }));
  const { wrapper } = setup();
  const { result } = await renderHook(() => useSetAvatarMutation(), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync(framed)).rejects.toMatchObject({ code: "IMAGE_UPLOAD_EXPIRED" });
  });
  expect(mockCreateUploadUrl).toHaveBeenCalledTimes(2);
});

test("does not ask for an upload URL for a file over the size limit", async () => {
  mockFileSize = 5 * 1024 * 1024 + 1;
  const { wrapper } = setup();
  const { result } = await renderHook(() => useSetAvatarMutation(), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync(framed)).rejects.toMatchObject({ code: "IMAGE_INVALID_SIZE" });
  });
  expect(mockCreateUploadUrl).not.toHaveBeenCalled();
});

test("retries the confirm once when another device changed the avatar at the same time", async () => {
  mockConfirm.mockRejectedValueOnce(createApiError("changed", { status: 409, code: "AVATAR_CHANGED_CONCURRENTLY" }));
  const { wrapper } = setup();
  const { result } = await renderHook(() => useSetAvatarMutation(), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync(framed)).resolves.toEqual(updatedUser);
  });
  expect(mockCreateUploadUrl).toHaveBeenCalledTimes(1);
  expect(mockConfirm).toHaveBeenCalledTimes(2);
});

test("refetches the user when the conflict survives the retry", async () => {
  mockConfirm.mockRejectedValue(createApiError("changed", { status: 409, code: "AVATAR_CHANGED_CONCURRENTLY" }));
  mockFindMe.mockResolvedValue({ data: { data: updatedUser } });
  const { wrapper } = setup();
  const { result } = await renderHook(() => useSetAvatarMutation(), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync(framed)).rejects.toMatchObject({
      status: 409,
      code: "AVATAR_CHANGED_CONCURRENTLY",
    });
  });
  expect(mockFindMe).toHaveBeenCalledWith({ throwOnError: true });
  expect(mockUpdateUser).toHaveBeenCalledWith(updatedUser);
});

test("without an answer the profile is loaded again: the change may have been made", async () => {
  const noAnswer = createConnectionError(new Error("timeout"));
  mockConfirm.mockRejectedValue(noAnswer);
  mockRemove.mockRejectedValue(noAnswer);
  mockUpdateMe.mockRejectedValue(noAnswer);
  mockRefreshProfile.mockResolvedValue(null);
  const { wrapper } = setup();
  const { result } = await renderHook(
    () => ({ set: useSetAvatarMutation(), remove: useRemoveAvatarMutation(), update: useUpdateProfileMutation() }),
    { wrapper },
  );

  await act(async () => void (await expect(result.current.set.mutateAsync(framed)).rejects.toBe(noAnswer)));
  expect(mockRefreshProfile).toHaveBeenCalledTimes(1);
  await act(async () => void (await expect(result.current.remove.mutateAsync()).rejects.toBe(noAnswer)));
  expect(mockRefreshProfile).toHaveBeenCalledTimes(2);
  await act(
    async () => void (await expect(result.current.update.mutateAsync({ username: "a.d" })).rejects.toBe(noAnswer)),
  );
  expect(mockRefreshProfile).toHaveBeenCalledTimes(3);
});

test("removing the avatar clears it on the stored user", async () => {
  mockRemove.mockResolvedValue({ data: undefined });
  const { client, wrapper } = setup();
  const { result } = await renderHook(() => useRemoveAvatarMutation(), { wrapper });

  await act(async () => {
    await result.current.mutateAsync();
  });

  const cleared = { ...user, details: { ...user.details, avatarUrl: null } };
  expect(mockRemove).toHaveBeenCalledWith({ throwOnError: true });
  expect(mockUpdateUser).toHaveBeenCalledWith(cleared);
  expect(client.getQueryData(profileKeys.me())).toEqual(cleared);
});

test("the photo counts as changing until the upload ends, also for a page opened again meanwhile", async () => {
  const tick = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  let prepare!: (prepared: typeof image) => void;
  mockPrepare.mockReturnValue(new Promise((resolve) => (prepare = resolve)));
  let confirm!: () => void;
  mockConfirm.mockReturnValue(new Promise((resolve) => (confirm = () => resolve({ data: { data: updatedUser } }))));
  const { wrapper } = setup();
  const first = await renderHook(() => useSetAvatarMutation(), { wrapper });
  await act(async () => void first.result.current.mutateAsync(framed));
  await first.unmount();

  const { result } = await renderHook(() => useIsChangingAvatar(), { wrapper });
  expect(result.current).toBe(true);
  await act(async () => prepare(image));
  await tick();
  expect(result.current).toBe(true);
  await act(async () => confirm());
  await tick();
  expect(result.current).toBe(false);
});
