// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editTitle,
  endReview,
  removeCover,
  restoreEvent,
  suspendEvent,
  suspendReportedEvent,
} from "@/features/events/actions";
import { ApiError } from "@/lib/api/api-error";
import { apiSend } from "@/lib/api/client";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiSend: vi.fn() }));

const eventId = "e0000000-0000-4000-8000-000000000001";

afterEach(() => void vi.clearAllMocks());

describe("changing an event", () => {
  const at = "2026-12-20T15:00:00.123Z";
  const loss = { photos: 12, event: false };

  it.each([
    [restoreEvent, "/restore", { suspendedAt: at, underReviewAt: null, newestEventReportAt: at, loss }],
    [endReview, "/lift-review", { underReviewAt: at, loss }],
    [suspendEvent, "/suspend", { loss }],
  ])("sends what the page showed, exactly as it came (%#)", async (change, route, shown) => {
    await expect(change({ eventId, shown } as never)).resolves.toBeNull();
    const path = `/api/v2/admin/events/${eventId}${route}`;
    expect(apiSend).toHaveBeenCalledExactlyOnceWith({ method: "POST", path, body: { shown } });
    for (const wrong of [undefined, { ...shown, loss: undefined }]) {
      await expect(change({ eventId, shown: wrong } as never)).resolves.toMatchObject({ next: "stop" });
    }
    expect(apiSend).toHaveBeenCalledTimes(1);
  });

  it("suspends from a report without a loss, and only for an id", async () => {
    await expect(suspendReportedEvent({ eventId })).resolves.toBeNull();
    const path = `/api/v2/admin/events/${eventId}/suspend`;
    expect(apiSend).toHaveBeenCalledExactlyOnceWith({ method: "POST", path });
    await expect(suspendReportedEvent({ eventId: "../me" })).resolves.toMatchObject({ next: "stop" });
    expect(apiSend).toHaveBeenCalledTimes(1);
  });

  it("leads to the event's page when a suspension from a report would delete the event", async () => {
    vi.mocked(apiSend).mockRejectedValueOnce(new ApiError({ code: "CHANGED_SINCE_SHOWN", status: 409 }));
    const refusal = await suspendReportedEvent({ eventId });
    expect(refusal).toMatchObject({ next: "stop", message: expect.stringContaining("on the event’s page") });
    vi.mocked(apiSend).mockRejectedValueOnce(new ApiError({ code: "NOT_FOUND", status: 404 }));
    await expect(suspendReportedEvent({ eventId })).resolves.toMatchObject({ next: "reload" });
  });

  it("removes only the cover the page knew of", async () => {
    await expect(removeCover({ eventId, coverVersion: "3f1c+/=" })).resolves.toBeNull();
    const path = `/api/v2/admin/events/${eventId}/cover?coverVersion=3f1c%2B%2F%3D`;
    expect(apiSend).toHaveBeenCalledExactlyOnceWith({ method: "DELETE", path });
    await expect(removeCover({ eventId } as never)).resolves.toMatchObject({ next: "stop" });
    expect(apiSend).toHaveBeenCalledTimes(1);
  });

  it("sends a new title alone, so that the description stays", async () => {
    await expect(editTitle({ eventId, title: "Weekend", shown: "Lake weekend" })).resolves.toBeNull();
    expect(apiSend).toHaveBeenCalledWith({
      method: "PATCH",
      path: `/api/v2/admin/events/${eventId}`,
      body: { title: "Weekend", shown: { title: "Lake weekend" } },
    });
  });

  it("refuses a title the dialog would have refused", async () => {
    await expect(editTitle({ eventId, title: " ", shown: "Lake weekend" })).resolves.toMatchObject({ next: "stop" });
    expect(apiSend).not.toHaveBeenCalled();
  });
});
