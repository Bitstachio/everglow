import { outOfMemoryLines, publicLines, waitUntilBack } from "./android-device-loss";

const PRIVATE = ["made-up-password", "someone@example.test", "https://everglow.social/join?code=made-up"];

test("shows when the connection broke, and on which side", () => {
  const server = [
    "--- adb starting (pid 2345) ---",
    "12-28 17:44:20.012  2345  2350 I adb     : transport.cpp:1165 emulator-5554: connection terminated: read failed",
    "adb I 12-28 17:48:40  2345  2350 transport.cpp:1165] emulator-5554: read failed: Connection reset by peer",
  ].join("\n");
  const emulator = [
    "12-28 17:44:20.010 +0000   512   530 I adbd    : host-13: connection terminated: write failed",
    "12-28 17:44:20.020 +0000     0     0 I init    : Service 'adbd' (pid 512) received signal 9",
    "12-28 17:44:20.030 +0000     0     0 I init    : ... started service 'adbd' has pid 4711",
    "12-28 17:44:20.040 +0000   300   300 I lowmemorykiller: Kill 'com.android.chrome' (901), uid 10146, oom_score_adj 900 to free 9000kB rss, 0kB swap; reason: x",
    "12-28 17:44:20.050 +0000   600   700 W Watchdog: *** WATCHDOG KILLING SYSTEM PROCESS: Blocked in handler",
  ].join("\n");

  expect(publicLines(server)).toEqual([
    "12-28 17:44:20.012 adb (2345) emulator-5554: connection terminated: read failed",
    "12-28 17:48:40 adb (2345) emulator-5554: read failed: Connection reset by peer",
    "(1 other lines left out)",
  ]);
  expect(publicLines(emulator)).toEqual([
    "12-28 17:44:20.010 adbd (512) host-13: connection terminated: write failed",
    "12-28 17:44:20.020 init (0) Service 'adbd' (pid 512) received signal 9",
    "12-28 17:44:20.030 init (0) ... started service 'adbd' has pid 4711",
    "12-28 17:44:20.040 lowmemorykiller (300) Kill 'com.android.chrome' (901), uid 10146, oom_score_adj 900",
    "12-28 17:44:20.050 Watchdog (600) *** WATCHDOG KILLING SYSTEM PROCESS",
    "(0 other lines left out)",
  ]);
});

test.each(PRIVATE)("never shows a command or what was typed: %s", (secret) => {
  const said = [
    `shell,v2:input text '${secret}'`,
    `service_to_fd shell:input text ${secret}`,
    `emulator-5554: connection terminated: ${secret}`,
    `emulator-5554: connection terminated: read failed ${secret}`,
    `emulator-5554: read failed: ${secret}`,
    `starting service '${secret}'...`,
    `Service 'adbd' (pid 1) received signal 9 ${secret}`,
    `Kill '${secret}' (901), uid 10146, oom_score_adj 900 to free 9000kB rss`,
    `*** WATCHDOG KILLING SYSTEM PROCESS: ${secret}`,
    secret,
  ];
  const programs = ["adb", "adbd", "init", "lowmemorykiller", "Watchdog", "ReactNativeJS", "ActivityManager"];
  const log = [
    ...programs.flatMap((program) => said.map((text) => `12-28 17:44:20.010 +0000   512   530 I ${program}: ${text}`)),
    ...said.map((text) => `adb I 12-28 17:44:20  2345  2350 transport.cpp:12] ${text}`),
    ...said,
  ].join("\n");

  const shown = publicLines(log).join("\n");
  expect(shown).toContain("connection terminated: read failed");
  expect(shown).not.toContain(secret);
  expect(outOfMemoryLines(`2026-12-28T17:44:20,123456+00:00 audit: ${secret}`)).toEqual(["none"]);
});

test("leaves out a program that is named like something every object has", () => {
  const log = ["constructor", "toString", "__proto__"].map((name) => `12-28 17:44:20.010  512  530 I ${name}: text`);
  expect(publicLines(log.join("\n"))).toEqual(["(3 other lines left out)"]);
});

test("shows which program the runner stopped when memory was used up", () => {
  const line = "2026-12-28T17:44:20,123456+00:00 Out of memory: Killed process 99 (qemu-system-x86)";
  expect(outOfMemoryLines(`${line} total-vm:1kB\n2026-12-28T17:44:21,000000+00:00 eth0: up`)).toEqual([line]);
});

describe("waiting for the emulator", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /** adb as it answers for an emulator that is there at these seconds, and has been up for so long. */
  const wait = async (isThere: (second: number) => boolean, upSeconds = 600) => {
    const start = Date.now();
    const waiting = waitUntilBack(start - 260_000, (args) => {
      if (!isThere((Date.now() - start) / 1000)) throw new Error("device offline");
      return args[0] === "get-state" ? "device\n" : `${upSeconds}.12 300.00\n`;
    });
    await jest.runAllTimersAsync();
    return [await waiting, (Date.now() - start) / 1000];
  };

  test("needs it for five seconds in a row", async () => {
    expect(await wait((second) => second >= 2 && second !== 5)).toEqual(["back", 11]);
  });

  test("notices that Android started again, because its logs are then gone", async () => {
    expect(await wait(() => true, 100)).toEqual(["restarted", 5]);
  });

  test("gives up after two minutes", async () => {
    expect(await wait(() => false)).toEqual(["gone", 120]);
  });
});
