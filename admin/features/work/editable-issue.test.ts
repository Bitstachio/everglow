import { describe, expect, it } from "vitest";
import {
  catchUp,
  changedFields,
  choicesFor,
  describeNewer,
  type EditableIssue,
  rebase,
} from "@/features/work/editable-issue";
import { emptyForm } from "@/features/work/issue-form";

const feature = { id: "t1", name: "Feature" };
const lena = { id: "m9", name: "Lena Moreau", handle: "lena", kind: "PERSON" as const };
const issue: EditableIssue = {
  key: "EV-1",
  version: 3,
  form: { ...emptyForm, title: "New title", status: "DONE", typeId: "t1", assigneeId: "m9", labelIds: ["l1"] },
  names: {
    type: feature,
    area: { id: "a1", name: "API" },
    project: null,
    assignee: lena,
    labels: [],
    parent: null,
    blockedBy: [],
  },
};

describe("rebase", () => {
  it("keeps what was changed here and takes the rest from the newer version", () => {
    const base = { ...emptyForm, title: "Old title", priority: "LOW" as const };
    const mine = { title: "Old title", priority: "HIGH" as const, status: "BACKLOG" as const };
    expect(rebase(mine, base, issue.form)).toEqual({ title: "New title", priority: "HIGH", status: "DONE" });
  });
});

describe("catchUp", () => {
  const base = { ...emptyForm, title: "Old title" };

  it("moves a draft on when the newer version changed something else", () => {
    const draft = { version: 1, base, mine: { ...base, priority: "HIGH" as const } };
    expect(catchUp(draft, issue)).toEqual({ version: 3, base: issue.form, mine: { ...issue.form, priority: "HIGH" } });
  });

  it("leaves it when both changed the same field, so that the tracker refuses", () => {
    const draft = { version: 1, base, mine: { ...base, title: "My title" } };
    expect(catchUp(draft, issue)).toBe(draft);
  });

  it("leaves a draft of this version alone", () => {
    const draft = { version: 3, base, mine: base };
    expect(catchUp(draft, issue)).toBe(draft);
  });
});

describe("changedFields", () => {
  it("doesn't mind the order of labels", () => {
    expect(changedFields({ labelIds: ["a", "b"], title: "x" }, { ...emptyForm, labelIds: ["b", "a"] })).toEqual([
      "title",
    ]);
  });
});

describe("choicesFor", () => {
  it("still offers what the issue has and nobody else can choose", () => {
    const none = { types: [feature], areas: [], labels: [], projects: [], members: [] };
    const choices = choicesFor(issue, none);
    expect(choices.types).toEqual([feature]);
    expect(choices.members).toEqual([lena]);
    expect(choices.projects).toEqual([]);
  });
});

describe("describeNewer", () => {
  it.each([
    ["status", "Status is now Done."],
    ["title", "The title is now “New title”."],
    ["assigneeId", "Assignee is now Lena Moreau."],
    ["projectId", "It is in no project now."],
    ["labelIds", "Labels are now none."],
    ["parent", "It has no parent issue now."],
    ["blockedBy", "Nothing blocks it now."],
  ] as const)("%s", (field, words) => {
    expect(describeNewer(field, issue)).toBe(words);
  });
});
