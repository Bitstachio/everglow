import { describe, expect, it } from "vitest";
import type { Actor } from "@/features/work/access";
import { findToLink, type Relation } from "@/features/work/find-to-link";
import { getIssue } from "@/features/work/get-issue";
import { addIssue, addPerson } from "@/features/work/testing/samples";
import { updateIssue } from "@/features/work/update-issue";

const setUp = async () => {
  const sam = await addPerson();
  const { key } = await addIssue(sam, { title: "Mine" });
  const find = (search: string, relation: Relation = "parent") => findToLink(sam, key, { relation, search });
  return { sam, key, find };
};
/** Issues that are newer and only name it, more of them than a menu shows. */
const nameOften = async (sam: Actor, key: string) => {
  for (let n = 1; n <= 9; n++) await addIssue(sam, { title: `Part ${n}`, description: `Part of ${key}` });
};

describe("findToLink", () => {
  it("puts the issue whose key was typed first, however many newer ones name it", async () => {
    const { sam, find } = await setUp();
    const { key } = await addIssue(sam, { title: "The one" });
    await nameOften(sam, key);
    for (const search of [key, key.toLowerCase(), key.replace("EV-", "")]) {
      const { issues, unfit } = await find(search);
      expect(issues[0]).toEqual({ key, title: "The one", status: "BACKLOG" });
      expect(issues).toHaveLength(8);
      expect(unfit).toBeNull();
    }
  });

  it("names the issue itself with the reason, and leaves it out when only a word was typed", async () => {
    const { key, find } = await setUp();
    expect(await find(key)).toEqual({
      issues: [],
      unfit: { key, title: "Mine", reason: "This is the issue itself." },
    });
    expect(await find("mine")).toEqual({ issues: [], unfit: null });
  });

  it("says that there is no such issue, but not for a bare number", async () => {
    const { sam, find } = await setUp();
    await addIssue(sam, { title: "Follows", description: "After EV-999999" });
    const { issues, unfit } = await find("EV-999999");
    expect(unfit).toEqual({ key: "EV-999999", title: null, reason: "There is no issue with this key." });
    expect(issues).toHaveLength(1);
    expect((await find("999999")).unfit).toBeNull();
  });

  it("says when the two would wait for each other", async () => {
    const { sam, key, find } = await setUp();
    const child = await addIssue(sam, { parentKey: key });
    const grandchild = await addIssue(sam, { parentKey: child.key });
    expect((await find(grandchild.key, "parent")).unfit?.reason).toContain("wait for each other");
    // This issue waits for its sub-issues anyway.
    expect((await find(grandchild.key, "blocker")).unfit).toBeNull();
    const waiting = await addIssue(sam, { blockedByKeys: [key] });
    expect((await find(waiting.key, "blocker")).unfit?.reason).toContain("wait for each other");
    expect((await find(waiting.key, "parent")).unfit).toBeNull();
  });

  it("says that an open issue can't be put in a closed one, which can still block it", async () => {
    const { sam, find } = await setUp();
    const { key } = await addIssue(sam);
    await updateIssue(sam, key, { version: 1, status: "DONE" });
    expect((await find(key, "parent")).unfit?.reason).toContain("It is closed.");
    expect((await find(key, "blocker")).unfit).toBeNull();
  });

  it("agrees with what can be saved", async () => {
    const { sam, key, find } = await setUp();
    const child = await addIssue(sam, { parentKey: key });
    const other = await addIssue(sam);
    for (const [found, relation] of [
      [child.key, "parent"],
      [child.key, "blocker"],
      [other.key, "parent"],
      [key, "blocker"],
    ] as const) {
      const { version } = await getIssue(sam, key);
      const input = relation === "parent" ? { parentKey: found } : { blockedByKeys: [found] };
      const isSaved = await updateIssue(sam, key, { version, ...input }).then(
        () => true,
        () => false,
      );
      expect([found, relation, (await find(found, relation)).unfit === null]).toEqual([found, relation, isSaved]);
      if (isSaved) await updateIssue(sam, key, { version: version + 1, parentKey: null, blockedByKeys: [] });
    }
  });

  it("takes no other relation", async () => {
    const { find } = await setUp();
    await expect(find("x", "friend" as Relation)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
