import { describe, expect, it } from "vitest";
import { branchNameOf } from "@/features/work/branch-name";

const nameOf = (title: string, type = "Feature", area = "Mobile") =>
  branchNameOf({ key: "EV-412", title, type: { name: type }, area: { name: area } });

describe("branchNameOf", () => {
  it.each([
    ["Save picked photos", "Feature", "Mobile", "feat/mobile/ev-412-save-picked-photos"],
    ["Rebuild the host’s member list", "Bug", "API", "fix/api/ev-412-rebuild-the-hosts-member-list"],
    ["Montréal: été / hiver", "Chore", "Infra", "chore/repo/ev-412-montreal-ete-hiver"],
    ["写真", "Feature", "API", "feat/api/ev-412"],
  ])("%s, %s, %s", (title, type, area, name) => {
    expect(nameOf(title, type, area)).toBe(name);
  });

  it("stops at a whole word when the title is long", () => {
    expect(nameOf("Show a clear message when an invite link has expired and more")).toBe(
      "feat/mobile/ev-412-show-a-clear-message-when-an-invite",
    );
  });

  it("holds only what is safe to paste into a terminal", () => {
    expect(nameOf('x"; rm -rf ~ $(id) `id`')).toMatch(/^[a-z0-9/-]+$/);
  });

  it("isn't guessed for two areas at once, or for a new type", () => {
    expect(nameOf("Title", "Feature", "API + Mobile")).toBeNull();
    expect(nameOf("Title", "Spike")).toBeNull();
    expect(nameOf("Title", "constructor")).toBeNull();
  });
});
