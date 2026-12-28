import { describe, expect, it } from "vitest";
import type { ActivityEntry } from "@/features/work/activity";
import { describeEntry } from "@/features/work/describe-activity";
import { describeActor } from "@/features/work/describe-issue";

const named = (name: string) => ({ id: name, name });
const link = (key: string) => ({ key, title: "Title" });

describe("describeEntry", () => {
  it.each<[ActivityEntry, string]>([
    [{ kind: "CREATED", data: {} }, "Created"],
    [{ kind: "CHANGED", data: { field: "status", from: "TODO", to: "IN_REVIEW" } }, "Moved to In Review"],
    [{ kind: "CHANGED", data: { field: "title", from: "Old", to: "New" } }, "Renamed, it was “Old”"],
    [{ kind: "CHANGED", data: { field: "assignee", from: null, to: named("Sam") } }, "Assigned to Sam"],
    [{ kind: "CHANGED", data: { field: "assignee", from: named("Sam"), to: null } }, "Unassigned"],
    [
      { kind: "CHANGED", data: { field: "project", from: named("Photo saving"), to: null } },
      "Taken out of Photo saving",
    ],
    [{ kind: "CHANGED", data: { field: "labels", from: [named("Contract change")], to: [] } }, "Labels: none"],
    [{ kind: "CHANGED", data: { field: "parent", from: null, to: link("EV-1") } }, "Made a sub-issue of EV-1"],
    [
      { kind: "CHANGED", data: { field: "blockedBy", from: [], to: [link("EV-1"), link("EV-2")] } },
      "Blocked by EV-1, EV-2",
    ],
    [{ kind: "CHANGED", data: { field: "blockedBy", from: [link("EV-1")], to: [] } }, "Not blocked any more"],
    [{ kind: "SUB_ISSUE_CLOSED", data: link("EV-3") }, "EV-3 closed"],
  ])("%j", (entry, words) => {
    expect(describeEntry(entry)).toBe(words);
  });

  it("never repeats what a changed description said", () => {
    expect(describeEntry({ kind: "CHANGED", data: { field: "description", from: "secret" } })).toBe(
      "Description edited",
    );
  });
});

it("names the person an agent acted for", () => {
  const claude = { name: "Claude" };
  const sam = { name: "Sam Reyes" };
  expect(describeActor(claude, sam)).toBe("Claude, for Sam Reyes");
  expect(describeActor(sam, null)).toBe("Sam Reyes");
});
