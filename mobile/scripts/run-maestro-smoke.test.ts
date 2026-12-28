import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { lookForCrashes, neededSecondOpening, screenTextAtFailure, SECOND_OPENING } from "./run-maestro-smoke";

const EMAIL = "smoke@example.test";
const PASSWORD = "made-up-password";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-screen-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A flow whose command failed with these texts on screen. */
const writeFailedFlow = (texts: string[]): void => {
  const hierarchy = "screen-hierarchy/step-012-tapOnElement-Continue.json";
  const flow = path.join(dir, "2026-01-02_080000", "Log in");
  fs.mkdirSync(path.join(flow, "screen-hierarchy"), { recursive: true });
  fs.writeFileSync(
    path.join(flow, "commands.json"),
    JSON.stringify([
      { command: {}, metadata: { status: "FAILED", artifacts: [{ type: "SCREEN_HIERARCHY", path: hierarchy }] } },
    ]),
  );
  fs.writeFileSync(
    path.join(flow, hierarchy),
    JSON.stringify({ children: texts.map((text) => ({ attributes: { text } })) }),
  );
};

test("leaves out screen text with a value, whole or typed in parts", () => {
  writeFailedFlow(["Email address", EMAIL, EMAIL.slice(1), `Hello ${PASSWORD}`, PASSWORD.slice(1), "Continue"]);

  expect(screenTextAtFailure(dir, 0, [EMAIL, PASSWORD])).toEqual(["Email address", "Continue"]);
});

test("leaves out all screen text when a value is too short to look for", () => {
  writeFailedFlow(["Email address", "short"]);

  expect(screenTextAtFailure(dir, 0, [EMAIL, "short"])).toEqual([]);
});

test("knows from the steps that ran whether the invite link was opened twice", () => {
  const flow = path.join(dir, "2026-01-02_080000", "Join wrong links");
  fs.mkdirSync(flow, { recursive: true });
  const write = (...steps: object[]) =>
    fs.writeFileSync(path.join(flow, "commands.json"), JSON.stringify(steps.map((command) => ({ command }))));
  const second = { openLinkCommand: { label: SECOND_OPENING } };

  // A skipped block lists its steps, but none of them ran.
  write({ openLinkCommand: {} }, { runFlowCommand: { commands: [second] } });
  expect(neededSecondOpening(dir, 0)).toBe(false);
  write({ openLinkCommand: {} }, { runFlowCommand: { commands: [second] } }, second);
  expect(neededSecondOpening(dir, 0)).toBe(true);
});

test("the flow has the step that is counted", () => {
  const flow = path.resolve(__dirname, "../.maestro/flows/join-paste-invalid.yaml");
  expect(fs.readFileSync(flow, "utf8")).toContain(`label: "${SECOND_OPENING}"`);
});

describe("looking for a crash", () => {
  const none = { crashes: [], freezes: 0 };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test("finds a report that comes 32 seconds late, and stops waiting then", async () => {
    const start = Date.now();
    const find = jest.fn(() =>
      Date.now() - start >= 32_000 ? { crashes: [["EXC_CRASH SIGABRT"]], freezes: 0 } : none,
    );
    const looking = lookForCrashes(2, find, 40_000);
    await jest.runAllTimersAsync();

    expect(await looking).toEqual({ crashes: [["EXC_CRASH SIGABRT"]], freezes: 0 });
    expect(Date.now() - start).toBe(32_000);
  });

  test("gives up after the time, and keeps what an earlier look found", async () => {
    const start = Date.now();
    const find = jest.fn(() => none).mockReturnValueOnce({ crashes: [], freezes: 1 });
    const looking = lookForCrashes(2, find, 40_000);
    await jest.runAllTimersAsync();

    expect(await looking).toEqual({ crashes: [], freezes: 1 });
    expect(Date.now() - start).toBe(40_000);
  });
});
