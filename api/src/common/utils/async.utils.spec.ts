import { setTimeout as sleep } from "node:timers/promises";
import { Lines, mapWithConcurrency } from "./async.utils";

describe("mapWithConcurrency", () => {
  it("keeps the input order and never runs more than the limit at once", async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency([30, 10, 20, 5, 15], 2, async (ms, index) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await sleep(ms);
      inFlight -= 1;
      return `${index}:${ms}`;
    });

    expect(results).toEqual(["0:30", "1:10", "2:20", "3:5", "4:15"]);
    expect(peak).toBe(2);
  });

  it("returns an empty list without calling the function", async () => {
    const fn = jest.fn();

    await expect(mapWithConcurrency([], 4, fn)).resolves.toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("rejects when a call does", async () => {
    await expect(
      mapWithConcurrency([1, 2], 2, (item) => (item === 2 ? Promise.reject(new Error("boom")) : Promise.resolve(item))),
    ).rejects.toThrow("boom");
  });
});

describe("Lines", () => {
  it("runs work with one key in the order asked for, also after one that failed, and other keys at once", async () => {
    const lines = new Lines();
    const ran: string[] = [];
    const work =
      (name: string, ms: number, fails = false) =>
      async () => {
        ran.push(`${name} starts`);
        await sleep(ms);
        ran.push(`${name} ends`);
        if (fails) throw new Error(name);
        return name;
      };

    const outcomes = await Promise.allSettled([
      lines.inTurn("a", work("first", 30, true)),
      lines.inTurn("a", work("second", 0)),
      lines.inTurn("b", work("other", 0)),
    ]);

    expect(outcomes.map(({ status }) => status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    expect(ran).toEqual(["first starts", "other starts", "other ends", "first ends", "second starts", "second ends"]);
  });

  it("forgets a key once nobody waits for it", async () => {
    const lines = new Lines();

    await Promise.all([lines.inTurn("a", () => sleep(1)), lines.inTurn("a", () => sleep(1))]);
    await sleep(0);

    expect(lines).toEqual(new Lines());
  });
});
