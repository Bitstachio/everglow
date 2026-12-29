import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  removeColons,
  removePrivatePictures,
  removeUnlistedFiles,
  scrubDirectory,
  secretForms,
  secretParts,
  TWO_PEOPLE_FLOW,
} from "./scrub-maestro-results";

const SECRET = 'p@ss "word"/1';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-scrub-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (relative: string, content: string | Buffer): string => {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

test("redacts the email and password from Maestro's commands.json", () => {
  const email = "smoke@example.test";
  const file = write(
    "run/Log in/commands.json",
    JSON.stringify({ env: { E2E_EMAIL: email, E2E_PASSWORD: SECRET, APP_ID: "com.example" } }, null, 2),
  );

  const result = scrubDirectory(dir, [email, SECRET]);

  const text = fs.readFileSync(file, "utf8");
  expect(text).not.toContain(email);
  expect(text).not.toContain(JSON.stringify(SECRET).slice(1, -1));
  expect(JSON.parse(text).env).toEqual({ E2E_EMAIL: "***", E2E_PASSWORD: "***", APP_ID: "com.example" });
  expect(result).toEqual({ redacted: [file], deleted: [], remaining: [] });
});

test("redacts raw and URL-encoded forms in logs", () => {
  const file = write("attempt-1.log", `typed ${SECRET}\nGET /login?p=${encodeURIComponent(SECRET)}\n`);

  scrubDirectory(dir, [SECRET]);

  expect(fs.readFileSync(file, "utf8")).toBe("typed ***\nGET /login?p=***\n");
});

test("deletes a binary file that holds the secret", () => {
  const file = write("screenshot.png", Buffer.concat([Buffer.from([0x89, 0, 0]), Buffer.from(SECRET)]));

  const result = scrubDirectory(dir, [SECRET]);

  expect(fs.existsSync(file)).toBe(false);
  expect(result.deleted).toEqual([file]);
  expect(result.remaining).toEqual([]);
});

test("leaves files without the secret untouched", () => {
  const file = write("report.xml", "<testsuites/>");
  const before = fs.statSync(file).mtimeMs;

  const result = scrubDirectory(dir, [SECRET]);

  expect(fs.readFileSync(file, "utf8")).toBe("<testsuites/>");
  expect(fs.statSync(file).mtimeMs).toBe(before);
  expect(result).toEqual({ redacted: [], deleted: [], remaining: [] });
});

test("ignores an empty secret and a missing directory", () => {
  write("report.xml", "<testsuites/>");
  expect(scrubDirectory(dir, [""])).toEqual({ redacted: [], deleted: [], remaining: [] });
  expect(scrubDirectory(path.join(dir, "missing"), [SECRET]).remaining).toEqual([]);
});

test("lists each distinct form once", () => {
  expect(secretForms("plain")).toEqual(["plain"]);
  expect(secretForms(SECRET)).toHaveLength(3);
});

test("keeps only the listed files", () => {
  const flow = "2026-01-02_080000/Log in";
  const kept = [
    "report.xml",
    "attempts.json",
    "attempt-1.log",
    "attempt-1-device-lost.log",
    "attempt-1/report.xml",
    `attempt-1/${flow}/commands.json`,
    `${flow}/commands.json`,
    `${flow}/logs/maestro.log`,
    `${flow}/screenshots/step-012-tapOnElement-Continue.png`,
    `${flow}/takeScreenshot/event-upload-home.png`,
    `attempt-1/${flow}/takeScreenshot/event-upload-home.png`,
  ].map((file) => write(file, "x"));
  const others = [
    `${flow}/logs/device-simulator.log`,
    `${flow}/logs/device-xctest.log`,
    `${flow}/screen-recording.mp4`,
    `${flow}/screenshots/notes.txt`,
    `${flow}/takeScreenshot/notes.txt`,
    "2026-01-02_080000/xctest_runner_2026-01-02_080000.log",
    "attempt-1/new-in-a-later-version.log",
  ].map((file) => write(file, "x"));
  const link = path.join(dir, "attempt-2.log");
  fs.symlinkSync(kept[0], link);

  expect(removeUnlistedFiles(dir)).toBe(others.length + 1);

  expect(kept.filter((file) => !fs.existsSync(file))).toEqual([]);
  expect([...others, link].filter((file) => fs.existsSync(file))).toEqual([]);
  expect(removeUnlistedFiles(path.join(dir, "missing"))).toBe(0);
});

test("redacts a value typed in parts", () => {
  const email = "smoke@example.test";
  const line = "2026-01-02 08:00:00.123456+0000 maestro-driver-iosUITests-Runner[812:3341] [TextInputHelper] text:";
  const file = write(
    "run/Log in/logs/maestro.log",
    [email.slice(1), SECRET.slice(1), JSON.stringify(SECRET.slice(1)), SECRET.slice(3)]
      .map((part) => `${line} ${part}\n`)
      .join(""),
  );

  const result = scrubDirectory(dir, [email, SECRET]);

  expect(fs.readFileSync(file, "utf8")).toBe(
    [`${line} ***\n`, `${line} ***\n`, `${line} "***"\n`, `${line} ***\n`].join(""),
  );
  expect(result).toEqual({ redacted: [file], deleted: [], remaining: [] });
});

test("reports a file that still holds a part of a value", () => {
  const file = write("attempt-1.log", `typed ${SECRET.slice(1)}\n`);
  const writeFile = jest.spyOn(fs, "writeFileSync").mockImplementation(() => undefined);
  try {
    expect(scrubDirectory(dir, [SECRET]).remaining).toEqual([file]);
  } finally {
    writeFile.mockRestore();
  }
});

test("leaves ordinary text that ends like a value", () => {
  const text = "https://example.test/login\nPassword\n";
  const file = write("attempt-1.log", text);

  scrubDirectory(dir, ["smoke@example.test", "made-up-password"]);

  expect(fs.readFileSync(file, "utf8")).toBe(text);
});

test("lists the endings of a value, down to half of it", () => {
  expect(secretParts("abcdefgh")).toEqual(["abcdefgh", "bcdefgh", "cdefgh"]);
  expect(secretParts("abcdefghijklmnop").at(-1)).toBe("ijklmnop");
  expect(secretParts("abc@example.test")).toEqual(["abc@example.test", "bc@example.test", "c@example.test"]);
  expect(secretParts("p@ssword")).toEqual(["p@ssword", "@ssword"]);
});

test("refuses a value too short to look for", () => {
  write("attempt-1.log", "typed abcdefg");
  expect(() => scrubDirectory(dir, ["abcdefg"])).toThrow("at least 8 characters");
});

test("leaves no colon in a path, which GitHub can't upload", () => {
  write("attempt-1/2026-01-02_080000/Join: wrong links/commands.json", "[]");
  removeColons(dir);
  expect(fs.existsSync(path.join(dir, "attempt-1/2026-01-02_080000/Join wrong links/commands.json"))).toBe(true);
  expect(() => removeColons(path.join(dir, "missing"))).not.toThrow();
});

describe("what the flow with two people could show", () => {
  const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const LINK = `https://everglow.example/join?code=${CODE}`;
  const flowFolder = TWO_PEOPLE_FLOW;
  const page = (...ids: string[]) => ({ children: ids.map((id) => ({ attributes: { "resource-id": id } })) });
  const failedStep = (flow: string, screen?: object) => {
    const folder = `2026-01-02_080000/${flow}`;
    if (screen) write(`${folder}/screen-hierarchy/step-001-tap.json`, JSON.stringify(screen));
    return write(`${folder}/screenshots/step-001-tap.png`, "x");
  };

  test("is named after the flow", () => {
    const flow = fs.readFileSync(path.join(__dirname, "../.maestro/flows/two-people.yaml"), "utf8");
    expect(flow).toContain(`name: "${TWO_PEOPLE_FLOW}"`);
  });

  test.each([
    ["the login page", page("com.android.chrome:id/coordinator")],
    ["the account page, with the email", page("account-settings")],
    ["the pasted link", page("paste-invite-sheet")],
    ["what was just copied, over the event", page("event-stats", "com.android.systemui:id/clipboard_ui")],
    ["a screen without saved texts", undefined],
  ])("deletes a picture of %s", (_name, screen) => {
    const picture = failedStep(flowFolder, screen);
    expect(removePrivatePictures(dir)).toBe(1);
    expect(fs.existsSync(picture)).toBe(false);
  });

  test("keeps a picture of the event", () => {
    const picture = failedStep(flowFolder, page("event-stats", "gallery-photo"));
    expect(removePrivatePictures(dir)).toBe(0);
    expect(fs.existsSync(picture)).toBe(true);
  });

  test("deletes a picture of an invite in any flow, and keeps the others", () => {
    failedStep("Event: create, add a photo, delete", page("invite-close"));
    failedStep("Profile", { attributes: { text: LINK } });
    const login = failedStep("Sign in", page("com.android.chrome:id/coordinator"));
    expect(removePrivatePictures(dir)).toBe(2);
    expect(fs.existsSync(login)).toBe(true);
  });

  test("redacts the code of an invite link", () => {
    const old = `everglowmobile://join/${CODE}`;
    const file = write("run/logs/maestro.log", `${LINK}\n${old}\n${encodeURIComponent(LINK)}\nphoto ${CODE}\n`);

    expect(scrubDirectory(dir, []).remaining).toEqual([]);

    expect(fs.readFileSync(file, "utf8")).toBe(
      "https://everglow.example/join?code=***\neverglowmobile://join/***\n" +
        `https%3A%2F%2Feverglow.example%2Fjoin%3Fcode%3D***\nphoto ${CODE}\n`,
    );
  });
});

describe("the script", () => {
  const run = (password: string) =>
    spawnSync(
      process.execPath,
      [require.resolve("tsx/cli"), path.join(__dirname, "scrub-maestro-results.ts"), dir, "E2E_EMAIL", "E2E_PASSWORD"],
      { env: { ...process.env, E2E_EMAIL: "smoke@example.test", E2E_PASSWORD: password }, encoding: "utf8" },
    );

  test("removes unlisted files and redacts the others", () => {
    const unlisted = write("run/Log in/logs/other.log", "x");
    const log = write("run/Log in/logs/maestro.log", `text: ${SECRET.slice(1)}\n`);

    expect(run(SECRET).status).toBe(0);

    expect(fs.existsSync(unlisted)).toBe(false);
    expect(fs.readFileSync(log, "utf8")).toBe("text: ***\n");
  });

  test("exits 1 when a part of a value is still there", () => {
    // Redacting the first "***xyz" leaves "***" in front of the second "xyz", which is that part again.
    write("attempt-1.log", "text: ***xyzxyz\n");

    const result = run("abcdef***xyz");

    expect(result.stderr).toContain("Secret still present in attempt-1.log");
    expect(result.status).toBe(1);
  });
});
