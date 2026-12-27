// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEvent } from "@/lib/api/events";
import { sampleOpenEvent } from "@/testing/sample-event";

vi.mock("@/lib/auth/auth0", () => ({ getAccessToken: async () => "token" }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ EVERGLOW_API_URL: "https://api.example.com" }) }));

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("getEvent", () => {
  it("never takes a missing closing date after a restore for a gallery that never closes", async () => {
    const event = sampleOpenEvent();
    fetchMock.mockResolvedValue(
      Response.json({ data: { ...event, galleryClosesAtOnceRestored: undefined }, meta: {} }),
    );
    await expect(getEvent(event.id)).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});
