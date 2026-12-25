import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAdminMe } from "@/lib/api/admin-me";
import { ApiError } from "@/lib/api/api-error";
import { requireStaff } from "@/lib/auth/staff";

vi.mock("@/lib/api/admin-me", () => ({ getAdminMe: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect to ${path}`);
  },
}));

const refuse = (status: number | null, code: string) =>
  vi.mocked(getAdminMe).mockRejectedValue(new ApiError({ status, code }));

beforeEach(() => {
  vi.mocked(getAdminMe).mockReset();
});

describe("requireStaff", () => {
  it("lets staff in", async () => {
    const staff = { id: "id", name: "Sam Sample", username: "sam", role: "MODERATOR" } as const;
    vi.mocked(getAdminMe).mockResolvedValue(staff);
    await expect(requireStaff()).resolves.toEqual(staff);
  });

  it.each([
    [403, "PLATFORM_MODERATOR_ONLY", "/no-access"],
    [403, "ACCOUNT_SUSPENDED", "/no-access"],
    [401, "UNAUTHORIZED", "/sign-in?notice=ended"],
    [401, "ACCOUNT_DELETION_IN_PROGRESS", "/sign-in?notice=ended"],
  ])("sends a %i %s to %s", async (status, code, path) => {
    refuse(status, code);
    await expect(requireStaff()).rejects.toThrow(`redirect to ${path}`);
  });

  it.each([
    [null, "TIMEOUT"],
    [null, "UNREACHABLE"],
    [200, "UNEXPECTED_RESPONSE"],
    [403, "UNEXPECTED_RESPONSE"],
    // Clear answers have one status each. The same code with another one isn't the API's own.
    [500, "PLATFORM_MODERATOR_ONLY"],
    // The dashboard's token was turned away, which says nothing about the person.
    [403, "TOKEN_NOT_FOR_ROUTE"],
    [429, "RATE_LIMIT_EXCEEDED"],
    [503, "SERVICE_UNAVAILABLE"],
  ])("shows the error screen on %s %s, neither in nor refused", async (status, code) => {
    refuse(status, code);
    await expect(requireStaff()).rejects.toBeInstanceOf(ApiError);
  });
});
