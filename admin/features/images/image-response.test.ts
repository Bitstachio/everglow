// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as openAccountPicture } from "@/app/(staff)/accounts/[accountId]/picture/route";
import { imageResponse } from "@/features/images/image-response";
import { openEvidence } from "@/lib/api/evidence";
import { getAccessToken } from "@/lib/auth/auth0";

vi.mock("@/lib/auth/auth0", () => ({ getAccessToken: vi.fn() }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ EVERGLOW_API_URL: "https://api.example.com" }) }));

const ID = "7c1e0000-0000-4000-8000-00000000a94f";
const TOKEN = "token-that-must-stay-secret";
const fetchMock = vi.fn<typeof fetch>();
const ask = (id = ID) => imageResponse(id, (reportId) => openEvidence(reportId, new AbortController().signal));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(getAccessToken).mockResolvedValue(TOKEN);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("imageResponse", () => {
  it("passes on the photo and nothing else the API said, and lets nobody keep it", async () => {
    fetchMock.mockResolvedValue(
      new Response("bytes", {
        headers: { "content-type": "image/jpeg", "content-length": "5", "x-request-id": "1", "set-cookie": "a=b" },
      }),
    );
    const response = await ask();
    expect(await response.text()).toBe("bytes");
    expect(Object.fromEntries(response.headers)).toEqual({
      "cache-control": "private, no-store",
      "content-type": "image/jpeg",
      "x-content-type-options": "nosniff",
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`https://api.example.com/api/v2/admin/reports/${ID}/evidence`);
  });

  it.each(["text/html", "image/svg+xml", "application/octet-stream", ""])("refuses %j as a photo", async (type) => {
    fetchMock.mockResolvedValue(new Response("<script>", { headers: { "content-type": type } }));
    const response = await ask();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ code: "UNEXPECTED_RESPONSE" });
  });

  it("passes on the API's refusal, with how long to wait", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        { code: "RATE_LIMIT_EXCEEDED", message: "private" },
        { status: 429, headers: { "retry-after": "42" } },
      ),
    );
    const response = await ask();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ code: "RATE_LIMIT_EXCEEDED" });
  });

  it("answers 502 when the API can't be reached, without saying more", async () => {
    fetchMock.mockRejectedValue(new TypeError("failed", { cause: new Error(TOKEN) }));
    const response = await ask();
    expect(response.status).toBe(502);
    expect(await response.text()).toBe('{"code":"UNREACHABLE"}');
  });

  it("asks for the profile picture that the page is about", async () => {
    fetchMock.mockResolvedValue(new Response("bytes", { headers: { "content-type": "image/jpeg" } }));
    const request = new NextRequest(`https://dashboard.example.com/accounts/${ID}/picture?version=5f%260c`);
    const response = await openAccountPicture(request, { params: Promise.resolve({ accountId: ID }) });
    expect(await response.text()).toBe("bytes");
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      `https://api.example.com/api/v2/admin/users/${ID}/picture?pictureVersion=5f%260c`,
    );
  });

  it("asks nothing for something that isn't a report ID", async () => {
    expect((await ask("../users")).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
