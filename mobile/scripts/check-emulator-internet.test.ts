import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "emulator-internet-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const program = (file: string, body: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), `#!/bin/sh\ncd "${dir}"\n${body}\n`, { mode: 0o755 });
};

/** Runs the check with a stand-in emulator that has internet on these boots. */
const check = (onlineOnBoot: number[]) => {
  fs.writeFileSync(path.join(dir, "boots"), "1\n");
  program("emulator/emulator", 'echo "$*" >> options; echo 2 >> boots');
  const online = onlineOnBoot.map((boot) => `[ "$boot" = ${boot} ]`).join(" || ") || "false";
  program(
    "bin/adb",
    `boot=$(tail -1 boots)\ncase "$*" in\n*getprop*) [ "$boot" = 2 ] && echo 1 ;;\n*nc*) ${online} ;;\nget-state) exit 1 ;;\nesac`,
  );
  const { status, stdout } = spawnSync(path.join(__dirname, "check-emulator-internet.sh"), {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
      ANDROID_HOME: dir,
      EMULATOR_PORT: "5554",
      EMULATOR_OPTIONS: "-no-window -noaudio",
      CHECK_DELAY_SECONDS: "0.05",
    },
  });
  const options = path.join(dir, "options");
  return { status, stdout, boots: fs.existsSync(options) ? fs.readFileSync(options, "utf8").trim().split("\n") : [] };
};

test("goes on when the emulator has internet", () => {
  expect(check([1])).toMatchObject({ status: 0, boots: [] });
});

test("boots the emulator again once, with the same options", () => {
  expect(check([2])).toMatchObject({ status: 0, boots: ["-port 5554 -avd test -no-window -noaudio"] });
});

test("stops with a clear message when there is still no internet", () => {
  const { status, stdout, boots } = check([]);

  expect(status).toBe(1);
  expect(boots).toHaveLength(1);
  expect(stdout).toContain("::error::The emulator has no internet, also after a second boot.");
});
