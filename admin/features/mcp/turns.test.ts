import { describe, expect, it, vi } from "vitest";
import { takeTurn } from "@/features/mcp/turns";

vi.mock("server-only", () => ({}));

/** Work that goes on until someone ends it. */
const workFor = (id: string, started: string[], name: string) => {
  let end = { well: () => {}, badly: () => {} };
  const work = new Promise<void>((resolve, reject) => (end = { well: resolve, badly: () => reject(new Error("no")) }));
  const done = takeTurn(id, () => {
    started.push(name);
    return work;
  });
  return { ...end, done };
};

describe("takeTurn", () => {
  it("lets two work at once, and the next in order when one is done, also when it failed", async () => {
    const started: string[] = [];
    const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => workFor("one", started, name)) as [
      ReturnType<typeof workFor>,
      ReturnType<typeof workFor>,
      ReturnType<typeof workFor>,
      ReturnType<typeof workFor>,
    ];
    expect(started).toEqual(["a", "b"]);
    b.badly();
    await expect(b.done).rejects.toThrow("no");
    await vi.waitFor(() => expect(started).toEqual(["a", "b", "c"]));
    for (const { well } of [a, c, d]) well();
    await Promise.all([a.done, c.done, d.done]);
    expect(started).toEqual(["a", "b", "c", "d"]);
  });

  it("doesn't let one agent wait for another", () => {
    const started: string[] = [];
    for (const name of ["a", "b", "c"]) workFor("busy", started, name);
    workFor("other", started, "x");
    expect(started).toEqual(["a", "b", "x"]);
  });
});
