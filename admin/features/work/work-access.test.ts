import { beforeEach, describe, expect, it, vi } from "vitest";
import { enterWork, stopAgentsOf } from "@/features/work/access";
import { getWorkAccess, requireWork } from "@/features/work/work-access";
import { WorkError, type WorkErrorCode } from "@/features/work/work-error";
import { getAdminMe } from "@/lib/api/admin-me";
import { ApiError } from "@/lib/api/api-error";

const SUBJECT = "google-oauth2|sample";
const getSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/admin-me", () => ({ getAdminMe: vi.fn() }));
vi.mock("@/lib/auth/auth0", () => ({ getAuth0: () => ({ getSession }) }));
vi.mock("@/features/work/access", () => ({ enterWork: vi.fn(), stopAgentsOf: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect to ${path}`);
  },
}));

const staff = { id: "id", name: "Dana Okafor", username: "dana", role: "MODERATOR" } as const;
const actor = { kind: "PERSON", id: "member" } as const;

const apiRefuses = (status: number | null, code: string) =>
  vi.mocked(getAdminMe).mockRejectedValue(new ApiError({ status, code }));
const trackerRefuses = (code: WorkErrorCode) => vi.mocked(enterWork).mockRejectedValue(new WorkError(code));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getSession.mockResolvedValue({ user: { sub: SUBJECT } });
  vi.mocked(getAdminMe).mockResolvedValue(staff);
  vi.mocked(enterWork).mockResolvedValue({
    actor,
    name: "Lena Moreau",
    handle: "lena",
    access: "WORK_ONLY",
  });
});

describe("requireWork", () => {
  it("lets staff in by what the API says about them", async () => {
    await expect(requireWork()).resolves.toMatchObject({ status: "in", actor, account: staff });
    expect(enterWork).toHaveBeenCalledExactlyOnceWith({ subject: SUBJECT, staff });
  });

  it("asks the tracker about someone the API clearly says isn't staff", async () => {
    apiRefuses(403, "PLATFORM_MODERATOR_ONLY");
    await expect(requireWork()).resolves.toMatchObject({
      status: "in",
      actor,
      account: { name: "Lena Moreau", username: "lena", role: null },
    });
    expect(enterWork).toHaveBeenCalledExactlyOnceWith({ subject: SUBJECT, staff: null });
  });

  it("lets nobody in by a role that is newer than this dashboard, and takes nothing away", async () => {
    vi.mocked(getAdminMe).mockResolvedValue({ ...staff, role: "UNKNOWN" });
    await expect(requireWork()).resolves.toMatchObject({ status: "down", reason: "NEW_ROLE" });
    expect(enterWork).not.toHaveBeenCalled();
    expect(stopAgentsOf).not.toHaveBeenCalled();
  });

  it("refuses them when the tracker doesn't know them", async () => {
    apiRefuses(403, "PLATFORM_MODERATOR_ONLY");
    trackerRefuses("NO_ACCESS");
    await expect(requireWork()).rejects.toThrow("redirect to /no-access");
  });

  it.each([
    [403, "ACCOUNT_SUSPENDED", "/no-access"],
    [401, "UNAUTHORIZED", "/sign-in?notice=ended"],
    [401, "ACCOUNT_DELETION_IN_PROGRESS", "/sign-in?notice=ended"],
    [401, "ACCOUNT_DELETED", "/sign-in?notice=ended"],
  ])("refuses a %i %s without asking the tracker", async (status, code, path) => {
    apiRefuses(status, code);
    await expect(requireWork()).rejects.toThrow(`redirect to ${path}`);
    expect(enterWork).not.toHaveBeenCalled();
  });

  it.each([
    [null, "TIMEOUT"],
    [null, "UNREACHABLE"],
    [200, "UNEXPECTED_RESPONSE"],
    [403, "UNEXPECTED_RESPONSE"],
    [403, "TOKEN_NOT_FOR_ROUTE"],
    [404, "NOT_FOUND"],
    [429, "RATE_LIMIT_EXCEEDED"],
    [500, "PLATFORM_MODERATOR_ONLY"],
    [503, "SERVICE_UNAVAILABLE"],
  ])("takes %s %s for no answer, and doesn't ask the tracker", async (status, code) => {
    apiRefuses(status, code);
    await expect(requireWork()).rejects.toBeInstanceOf(ApiError);
    expect(enterWork).not.toHaveBeenCalled();
  });

  it("never enters without the id of the checked session", async () => {
    getSession.mockResolvedValue(null);
    await expect(requireWork()).rejects.toThrow("redirect to /sign-in?notice=ended");
    expect(enterWork).not.toHaveBeenCalled();
  });
});

describe("the agents of someone who comes to the dashboard", () => {
  it("stop when the API says the person is suspended", async () => {
    apiRefuses(403, "ACCOUNT_SUSPENDED");
    await expect(getWorkAccess()).resolves.toEqual({ status: "no-access", reason: "suspended" });
    expect(stopAgentsOf).toHaveBeenCalledExactlyOnceWith(SUBJECT);
  });

  it.each([
    [401, "UNAUTHORIZED"],
    [null, "TIMEOUT"],
    [503, "SERVICE_UNAVAILABLE"],
  ])("keep working after %s %s, which says nothing about the person", async (status, code) => {
    apiRefuses(status, code);
    await getWorkAccess().catch(() => {});
    expect(stopAgentsOf).not.toHaveBeenCalled();
  });

  it("don't matter to the refusal when the tracker is down", async () => {
    apiRefuses(403, "ACCOUNT_SUSPENDED");
    vi.mocked(stopAgentsOf).mockRejectedValue(new WorkError("UNAVAILABLE"));
    await expect(requireWork()).rejects.toThrow("redirect to /no-access");
  });
});

describe("when the tracker can't answer", () => {
  it.each(["NOT_CONFIGURED", "UNAVAILABLE"] as const)("%s keeps staff on the page, without an actor", async (code) => {
    trackerRefuses(code);
    await expect(requireWork()).resolves.toEqual({ status: "down", reason: code, account: staff });
  });

  it.each(["NOT_CONFIGURED", "UNAVAILABLE"] as const)("%s lets nobody else in", async (code) => {
    apiRefuses(403, "PLATFORM_MODERATOR_ONLY");
    trackerRefuses(code);
    await expect(requireWork()).rejects.toThrow("redirect to /no-access");
    await expect(getWorkAccess()).resolves.toEqual({ status: "down", reason: code, account: null });
  });

  it("doesn't hide a mistake of ours", async () => {
    vi.mocked(enterWork).mockRejectedValue(new Error("a bug"));
    await expect(requireWork()).rejects.toThrow("a bug");
  });
});
