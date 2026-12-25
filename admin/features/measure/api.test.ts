import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { rangeReader } from "@/features/measure/api";
import { ApiError } from "@/lib/api/api-error";
import { apiGet } from "@/lib/api/client";

vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

const getNumbers = rangeReader("/api/v2/admin/metrics/growth", z.string());

beforeEach(() => {
  vi.mocked(apiGet).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reading numbers", () => {
  it("asks for the days of the page", async () => {
    vi.mocked(apiGet).mockResolvedValue("numbers");
    await expect(getNumbers("2026-11-21", "2026-12-20")).resolves.toBe("numbers");
    expect(vi.mocked(apiGet).mock.calls[0]![0]).toBe("/api/v2/admin/metrics/growth?from=2026-11-21&to=2026-12-20");
  });

  it("turns a failed route into no answer, so the other cards still show", async () => {
    vi.mocked(apiGet).mockRejectedValue(new ApiError({ code: "TIMEOUT", status: null }));
    await expect(getNumbers("2026-11-21", "2026-12-20")).resolves.toBeNull();
  });

  it("doesn't hide a mistake of our own", async () => {
    vi.mocked(apiGet).mockRejectedValue(new TypeError("broken"));
    await expect(getNumbers("2026-11-21", "2026-12-20")).rejects.toThrow("broken");
  });
});
