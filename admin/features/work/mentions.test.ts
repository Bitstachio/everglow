import { describe, expect, it } from "vitest";
import { findMentions } from "@/features/work/mentions";

describe("findMentions", () => {
  it("finds people and issues, each once", () => {
    const text = "@dana and @sam.r: EV-412 blocks EV-415. Ask @Dana about EV-412!";
    expect(findMentions(text)).toEqual({ handles: ["dana", "sam.r"], numbers: [412, 415] });
  });

  it.each([
    ["Thanks @sam.r.", ["sam.r"]],
    ["(@lena)", ["lena"]],
    ["**@lena**", ["lena"]],
    ["@dana, @lena", ["dana", "lena"]],
    ["mail sam@example.com", []],
    ["https://example.com/@dana", []],
    ["just an @", []],
    ["see `@override` here", []],
    ["```ts\n@Injectable()\n```\nthen @dana", ["dana"]],
    ["~~~\n@lena\n~~~", []],
    ["```\n@lena, in a block nobody closed", []],
  ])("reads the people in %j", (text, handles) => {
    expect(findMentions(text).handles).toEqual(handles);
  });

  it.each([
    ["(EV-412)", [412]],
    ["EV-412's list", [412]],
    ["feat/mobile/ev-412-save", []],
    ["EV-412-save", []],
    ["DEV-412", []],
    ["EV-0 and EV-99999999999", []],
    ["`EV-412`", []],
  ])("reads the issues in %j", (text, numbers) => {
    expect(findMentions(text).numbers).toEqual(numbers);
  });

  it.each(["`", "```\n", "@a.", "EV-1", "@", "~~~\n@"])("stays quick on 50,000 characters of %j", (part) => {
    const started = performance.now();
    findMentions(part.repeat(50_000 / part.length));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
