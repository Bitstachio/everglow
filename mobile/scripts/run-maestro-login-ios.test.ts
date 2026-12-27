import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { screenTextAtFailure } from "./run-maestro-login-ios";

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
