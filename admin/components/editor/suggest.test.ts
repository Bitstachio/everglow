import { describe, expect, it } from "vitest";
import { suggestPeople } from "@/components/editor/suggest";

const people = [
  { handle: "claude", name: "Claude" },
  { handle: "dana", name: "Dana Okafor" },
  { handle: "sam.r", name: "Sam Reyes" },
];

const suggest = (text: string) => suggestPeople(people, text, text.length)?.matches.map(({ handle }) => handle);

describe("suggestPeople", () => {
  it.each([
    ["@", ["claude", "dana", "sam.r"]],
    ["Can you look, @SA", ["sam.r"]],
    ["@rey", ["sam.r"]],
    ["(@sam.r", ["sam.r"]],
    ["mail sam@d", undefined],
    ["@nobody", undefined],
    ["@dana ", undefined],
    ["no name here", undefined],
  ])("%j", (text, handles) => {
    expect(suggest(text)).toEqual(handles);
  });

  it("looks only at what stands before the cursor, and says where the name starts", () => {
    expect(suggestPeople(people, "ask @da about it", 7)).toMatchObject({ from: 5, matches: [{ handle: "dana" }] });
  });
});
