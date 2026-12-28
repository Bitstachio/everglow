import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { appEvents } from "./android-crash-events";

const APP = "social.everglow.app";

test("finds a crash and a freeze of the app, without their messages", () => {
  const log = [
    "--------- beginning of events",
    `I/am_crash(  512): [4321,0,${APP},551042630,java.lang.IllegalStateException,smoke@example.test, at /data/user/0,MainActivity.kt,12,0]`,
    `I/am_crash(  512): [4322,0,${APP},551042630,Native crash,Segmentation fault,NULL,0,0]`,
    `I/am_anr  (  512): [0,4323,${APP},551042630,Input dispatching timed out (${APP}/.MainActivity)]`,
  ].join("\n");

  expect(appEvents(log, APP)).toEqual(["java.lang.IllegalStateException", "Native crash", null]);
});

test("ignores other programs, also when they name the app", () => {
  const log = [
    `I/am_anr  (  512): [0,900,com.google.android.apps.nexuslauncher,818,Input dispatching timed out, ${APP},1,x]`,
    `I/am_crash(  512): [901,0,com.android.chrome,818,java.lang.Error,${APP},A.java,1,0]`,
    `I/am_crash(  512): [902,0,${APP}.other,818,java.lang.Error,x,A.java,1,0]`,
    `I/am_proc_start(  512): [0,4321,10190,${APP},next-top-activity,{${APP}/.MainActivity}]`,
  ].join("\n");

  expect(appEvents(log, APP)).toEqual([]);
  expect(appEvents("", APP)).toEqual([]);
});

// The log is public, and adb's output can hold the message of any crash.
test.each([
  ["fails", "exit 3", "exit code 3"],
  ["prints more than the limit", "head -c 3000000 /dev/zero | tr '\\0' x", "ENOBUFS"],
])("prints only the reason when adb %s", (_, end, reason) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "stand-in-adb-"));
  const told = "someone@example.test https://everglow.social/join?code=made-up";
  fs.writeFileSync(path.join(bin, "adb"), `#!/bin/sh\necho "${told}"\necho "${told}" >&2\n${end}\n`, { mode: 0o755 });
  const code = `
    import { androidCrashFinder } from "./scripts/android-crash-events";
    import { lookForCrashes } from "./scripts/run-maestro-smoke";
    lookForCrashes(1, androidCrashFinder("${APP}"), 0).then((found) => console.log(JSON.stringify(found)));`;
  const root = path.resolve(__dirname, "..");
  const { stdout, stderr } = spawnSync(path.join(root, "node_modules/.bin/tsx"), ["-e", code], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  fs.rmSync(bin, { recursive: true, force: true });

  expect(stderr).toBe(`Could not look for crashes of Everglow in attempt 1 (${reason}).\n`);
  expect(JSON.parse(stdout)).toEqual({ crashes: [], freezes: 0, crashCheckFailed: reason });
});
