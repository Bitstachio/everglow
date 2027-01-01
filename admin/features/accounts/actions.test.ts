// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { refresh } from "next/cache";
import { deleteAccount, liftSuspension, removePicture, suspendAccount } from "@/features/accounts/actions";
import { ApiError } from "@/lib/api/api-error";
import { apiSend } from "@/lib/api/client";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiSend: vi.fn() }));

const userId = "a0000000-0000-4000-8000-000000000001";
const suspendedAt = "2026-12-20T15:00:00.123Z";

afterEach(() => void vi.clearAllMocks());

describe("changing an account", () => {
  it.each([
    [suspendAccount, "suspend", {}, {}],
    [liftSuspension, "unsuspend", { suspendedAt }, { body: { shown: { suspendedAt } } }],
  ])("asks Everglow to do it, and only for an id", async (change, route, shown, sent) => {
    await expect(change({ userId, ...shown } as never)).resolves.toBeNull();
    expect(apiSend).toHaveBeenCalledWith({ method: "POST", path: `/api/v2/admin/users/${userId}/${route}`, ...sent });
    await expect(change({ ...shown, userId: "../me" } as never)).resolves.toMatchObject({ next: "stop" });
    expect(apiSend).toHaveBeenCalledTimes(1);
  });

  it("removes the picture that the page showed, and no other", async () => {
    await expect(removePicture({ userId, pictureVersion: "3f1c+/=" })).resolves.toBeNull();
    expect(apiSend).toHaveBeenCalledExactlyOnceWith({
      method: "DELETE",
      path: `/api/v2/admin/users/${userId}/picture?pictureVersion=3f1c%2B%2F%3D`,
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    for (const input of [{ userId }, { userId, pictureVersion: "" }, { userId: "../me", pictureVersion: "3f1c" }]) {
      await expect(removePicture(input as never)).resolves.toMatchObject({ next: "stop" });
    }
    expect(apiSend).toHaveBeenCalledTimes(1);
  });

  it("deletes one only with a choice about the photos, and doesn't show its page again", async () => {
    await expect(deleteAccount({ userId, photos: "KEEP" })).resolves.toBeNull();
    expect(apiSend).toHaveBeenCalledExactlyOnceWith({
      method: "DELETE",
      path: `/api/v2/admin/users/${userId}?photos=KEEP`,
    });
    expect(refresh).not.toHaveBeenCalled();
    for (const input of [{ userId }, { userId, photos: "LATER" }, { userId: "../me", photos: "KEEP" }]) {
      await expect(deleteAccount(input as never)).resolves.toMatchObject({ next: "stop" });
    }
    expect(apiSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["CANNOT_DELETE_MODERATOR", 403, "stop", "belongs to a moderator"],
    ["OWN_REPORT_WAITS", 403, "stop", "can’t suspend or delete any account"],
    ["CANNOT_DECIDE_OWN_CASE", 403, "stop", "Another moderator has to do this"],
    ["NOT_FOUND", 404, "reload", "doesn’t exist any more"],
    ["ACCOUNT_DELETION_UNAVAILABLE", 503, "retry", "can’t delete accounts right now. Try again later"],
  ])("says in plain words why it wasn't deleted: %s", async (code, status, next, words) => {
    vi.spyOn(console, "error").mockReturnValue();
    vi.mocked(apiSend).mockRejectedValueOnce(new ApiError({ code, status }));
    await expect(deleteAccount({ userId, photos: "DELETE" })).resolves.toEqual({
      next,
      message: expect.stringContaining(words) as string,
    });
  });

  it("doesn't tell a moderator who reported them, only that their report waits", async () => {
    vi.mocked(apiSend).mockRejectedValue(new ApiError({ code: "OWN_REPORT_WAITS", status: 403 }));
    const refusal = await suspendAccount({ userId });
    // Reloading wouldn't help, and a word about this account would say too much.
    expect(refusal).toMatchObject({
      next: "stop",
      message: expect.stringContaining("can’t suspend or delete any account") as string,
    });
    expect(refusal!.message).not.toMatch(/this account|them|they|reported you|filed|reload/i);
  });

  it("says every reason a case can be a moderator's own, because the API doesn't say which it is", async () => {
    vi.mocked(apiSend).mockRejectedValue(new ApiError({ code: "CANNOT_DECIDE_OWN_CASE", status: 403 }));
    await expect(suspendAccount({ userId })).resolves.toEqual({
      next: "stop",
      message:
        "This is your own case: you organize the event or used to, you filed one of the open reports in it, or a report about you in it wasn’t dismissed. Another moderator has to do this. If none can, whoever runs Everglow has to give someone else the role.",
    });
  });
});
