import { ConfigService } from "@nestjs/config";
import { reportPushWaitMs, reportPushWaitsFrom } from "./report-push-rounds";

// What the rounds do with these waits is tested against a real Postgres, in test/db/report-pushes.db.spec.ts.
describe("report push waits", () => {
  const minutesAfterEach = (firstMinutes: number, maxMinutes: number) =>
    [0, 1, 2, 3, 4, 5, 2000].map((step) => reportPushWaitMs(step, { firstMinutes, maxMinutes }) / 60_000);

  it.each([
    [5, 60, [5, 10, 20, 40, 60, 60, 60]],
    [4, 7, [4, 7, 7, 7, 7, 7, 7]],
    [1, 1, [1, 1, 1, 1, 1, 1, 1]],
  ])("double from %p up to %p minutes", (first, max, waits) => {
    expect(minutesAfterEach(first, max)).toEqual(waits);
  });

  it("come from the settings, 5 and 60 minutes when unset", () => {
    const settings: Record<string, number> = {};
    const config = { get: (key: string) => settings[key] } as unknown as ConfigService;

    expect(reportPushWaitsFrom(config)).toEqual({ firstMinutes: 5, maxMinutes: 60 });
    settings["notifications.reportFirstWaitMinutes"] = 2;
    settings["notifications.reportMaxWaitMinutes"] = 30;
    expect(reportPushWaitsFrom(config)).toEqual({ firstMinutes: 2, maxMinutes: 30 });
  });
});
