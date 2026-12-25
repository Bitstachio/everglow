import { describe, expect, it } from "vitest";
import { emptyForm, toInput } from "@/features/work/issue-form";
import { isUntouched, templateFor } from "@/features/work/issue-templates";

describe("toInput", () => {
  it("sends nobody and nothing as null, and keys one by one", () => {
    expect(toInput({ ...emptyForm, title: "Title", parent: " ev-1 ", blockedBy: "EV-2, ev-3;EV-4\nEV-5" })).toEqual({
      title: "Title",
      description: "",
      status: "BACKLOG",
      priority: "NONE",
      typeId: "",
      areaId: "",
      projectId: null,
      assigneeId: null,
      labelIds: [],
      parentKey: "ev-1",
      blockedByKeys: ["EV-2", "ev-3", "EV-4", "EV-5"],
    });
    expect(toInput(emptyForm)).toMatchObject({ parentKey: null, blockedByKeys: [] });
  });
});

describe("the template of a type", () => {
  it("gives way to another one only until someone writes", () => {
    const bug = templateFor("Bug");
    expect(bug).toContain("## Steps to reproduce");
    expect(isUntouched(bug)).toBe(true);
    expect(isUntouched("  \n")).toBe(true);
    expect(isUntouched(`${bug} `.replace("1. ", "1. Open it"))).toBe(false);
  });

  it("is empty for a type the team added", () => {
    expect(templateFor("Spike")).toBe("");
    expect(templateFor(undefined)).toBe("");
  });
});
