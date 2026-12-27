import { beforeEach, describe, expect, it, vi } from "vitest";
import { addIssue, saveIssue, searchIssues } from "@/features/work/actions";
import { createIssue } from "@/features/work/create-issue";
import { findToLink } from "@/features/work/find-to-link";
import { emptyForm, toInput } from "@/features/work/issue-form";
import type { IssueDetails } from "@/features/work/issue-shape";
import { getIssue } from "@/features/work/get-issue";
import { updateIssue } from "@/features/work/update-issue";
import { getWorkAccess } from "@/features/work/work-access";
import { WorkError, type WorkErrorCode } from "@/features/work/work-error";
import { ApiError } from "@/lib/api/api-error";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/features/work/work-access", () => ({ getWorkAccess: vi.fn() }));
vi.mock("@/features/work/create-issue", () => ({ createIssue: vi.fn() }));
vi.mock("@/features/work/update-issue", () => ({ updateIssue: vi.fn() }));
vi.mock("@/features/work/find-to-link", () => ({ findToLink: vi.fn() }));
vi.mock("@/features/work/get-issue", () => ({ getIssue: vi.fn() }));

const actor = { kind: "PERSON", id: "member" } as const;
const KEY = "00000000-0000-4000-8000-000000000001";
const input = toInput({ ...emptyForm, title: "Title" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(getWorkAccess).mockResolvedValue({
    status: "in",
    actor,
    account: { name: "Lena", username: "lena", role: null },
  });
  vi.mocked(createIssue).mockResolvedValue({ key: "EV-9" } as IssueDetails);
});

describe("who may change something", () => {
  it("is asked with every change, and only the checked sign-in says who it is", async () => {
    await expect(addIssue(input, KEY)).resolves.toEqual({ saved: "EV-9" });
    expect(createIssue).toHaveBeenCalledExactlyOnceWith(actor, input, { requestKey: KEY });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([
    [{ status: "signed-out" as const }, "Your sign-in ended"],
    [{ status: "no-access" as const, reason: "suspended" as const }, "can’t use the issue tracker any more"],
    [{ status: "no-access" as const, reason: "not-staff" as const }, "can’t use the issue tracker any more"],
    [{ status: "down" as const, reason: "UNAVAILABLE" as const, account: null }, "couldn’t check your access"],
  ])("stops at %j", async (access, words) => {
    vi.mocked(getWorkAccess).mockResolvedValue(access);
    const answer = await addIssue(input, KEY);
    expect(answer.refusal?.message).toContain(words);
    expect(answer.refusal?.message).toContain("nothing was saved");
    expect(createIssue).not.toHaveBeenCalled();
    // Only someone shut out loses the page. Anyone else may be in the middle of a text.
    expect(refresh).toHaveBeenCalledTimes(access.status === "no-access" ? 1 : 0);
  });

  it("stops when the Everglow API doesn't answer", async () => {
    vi.mocked(getWorkAccess).mockRejectedValue(new ApiError({ status: 503, code: "UNAVAILABLE" }));
    expect((await addIssue(input, KEY)).refusal?.message).toContain("nothing was saved");
    expect(createIssue).not.toHaveBeenCalled();
  });
});

describe("a refusal", () => {
  const refuse = async (code: WorkErrorCode, fields?: string[]) => {
    vi.mocked(createIssue).mockRejectedValue(new WorkError(code, { fields }));
    return (await addIssue(input, KEY)).refusal;
  };

  it("names the fields to look at", async () => {
    expect(await refuse("INVALID_INPUT", ["areaId"])).toMatchObject({ next: "stop", fields: ["areaId"] });
    expect(refresh).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("shows the page again when another issue is in the way, without offering to load it", async () => {
    expect(await refuse("OPEN_SUB_ISSUES")).toMatchObject({ next: "stop" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("names the issue that an earlier try made", async () => {
    const made = { issueKey: "EV-8", commentId: null };
    vi.mocked(createIssue).mockRejectedValue(new WorkError("SAVED_BEFORE", { made }));
    const { refusal } = await addIssue(input, KEY);
    expect(refusal).toMatchObject({ next: "stop", firstTry: { issueKey: "EV-8" } });
    expect(refusal?.message).toContain("Your first try did make an issue, EV-8, without what you changed since");
  });

  it("doesn't claim that nothing was saved when nobody can know", async () => {
    expect((await refuse("UNAVAILABLE"))?.message).toContain("may or may not have happened");
    expect(console.error).toHaveBeenCalledOnce();
  });

  it("leaves a mistake of ours to the error page and the log", async () => {
    vi.mocked(createIssue).mockRejectedValue(new TypeError("a bug"));
    await expect(addIssue(input, KEY)).rejects.toThrow("a bug");
  });
});

describe("saveIssue", () => {
  const issue = {
    key: "EV-9",
    version: 4,
    title: "Newer title",
    description: "",
    status: "DONE",
    priority: "NONE",
    type: { id: "t", name: "Bug" },
    area: { id: "a", name: "API" },
    project: null,
    assignee: null,
    labels: [],
    parent: null,
    blockedBy: [],
  } as unknown as IssueDetails;

  it("saves for the person who is signed in", async () => {
    vi.mocked(updateIssue).mockResolvedValue(issue);
    await expect(saveIssue("EV-9", { version: 3, title: "Mine" })).resolves.toMatchObject({
      saved: { version: 4, form: { title: "Newer title" } },
    });
    expect(updateIssue).toHaveBeenCalledExactlyOnceWith(actor, "EV-9", { version: 3, title: "Mine" });
  });

  it("brings the newer version when someone else was first", async () => {
    vi.mocked(updateIssue).mockRejectedValue(new WorkError("CHANGED_SINCE"));
    vi.mocked(getIssue).mockResolvedValue(issue);
    const answer = await saveIssue("EV-9", { version: 3, title: "Mine" });
    expect(answer).toMatchObject({
      refusal: { next: "reload" },
      newer: { version: 4, form: { title: "Newer title" } },
    });
    // The page behind it shows the older one.
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("still refuses in words when the newer version can't be read", async () => {
    vi.mocked(updateIssue).mockRejectedValue(new WorkError("CHANGED_SINCE"));
    vi.mocked(getIssue).mockRejectedValue(new WorkError("UNAVAILABLE"));
    expect((await saveIssue("EV-9", { version: 3 })).refusal?.message).toContain("This was changed");
  });

  it("takes only a text as the key", async () => {
    expect((await saveIssue({ evil: true } as unknown as string, { version: 3 })).refusal?.next).toBe("reload");
    expect(updateIssue).not.toHaveBeenCalled();
  });
});

describe("searchIssues", () => {
  it("answers what the tracker found, and draws no page again", async () => {
    const found = { issues: [{ key: "EV-3", title: "Add a route", status: "TODO" as const }], unfit: null };
    vi.mocked(findToLink).mockResolvedValue(found);
    expect(await searchIssues("EV-9", "parent", "route")).toEqual(found);
    expect(findToLink).toHaveBeenCalledExactlyOnceWith(actor, "EV-9", { relation: "parent", search: "route" });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("answers null to someone without access, to a wrong value and in an outage", async () => {
    expect(await searchIssues("EV-9", "parent", { not: "text" } as unknown as string)).toBeNull();
    vi.mocked(getWorkAccess).mockResolvedValueOnce({ status: "signed-out" });
    expect(await searchIssues("EV-9", "parent", "route")).toBeNull();
    expect(findToLink).not.toHaveBeenCalled();
    vi.mocked(findToLink).mockRejectedValue(new WorkError("UNAVAILABLE"));
    expect(await searchIssues("EV-9", "parent", "route")).toBeNull();
    expect(console.error).toHaveBeenCalledOnce();
  });
});
