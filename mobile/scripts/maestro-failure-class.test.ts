import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  classifyMaestroFailure,
  failedHierarchyPaths,
  hierarchyText,
  isLostDevice,
  runsAgain,
  type MaestroFailureClass,
  shouldRetryMaestroFailure,
} from "./maestro-failure-class";

test("retries an unreachable XCTest driver", () => {
  const failureClass = classifyMaestroFailure(
    "xcuitest.XCTestDriverClient$XCTestDriverUnreachable: Failed to reach XCUITest Server in restart",
  );
  expect(failureClass).toBe("flake");
  expect(shouldRetryMaestroFailure(failureClass, 1)).toBe(true);
});

test("retries a simulator that became unreachable", () => {
  expect(
    classifyMaestroFailure("maestro.DeviceUnreachableException: Device became unreachable during deviceInfo"),
  ).toBe("flake");
  expect(classifyMaestroFailure("Device became unreachable during deviceInfo")).toBe("flake");
});

test("retries a dead local driver port", () => {
  const failureClass = classifyMaestroFailure(
    "java.net.ConnectException: Failed to connect to /127.0.0.1:49889\nCaused by: java.net.ConnectException: Connection refused",
  );
  expect(failureClass).toBe("flake");
});

test("retries a hierarchy update the XCTest server rejected", () => {
  expect(classifyMaestroFailure("XCUITestServerError 500 kAXErrorInvalidUIElement")).toBe("flake");
});

test("retries transient Android UiAutomation and offline emulator errors", () => {
  expect(classifyMaestroFailure("java.lang.IllegalStateException: UiAutomation not connected")).toBe("flake");
  expect(classifyMaestroFailure("adb: device offline")).toBe("flake");
});

test("retries when a wait in the login helper runs out", () => {
  const login = readFileSync(join(__dirname, "../.maestro/helpers/login.yaml"), "utf8");
  const waits = [...login.matchAll(/extendedWaitUntil:\s+visible: "(.+)"/g)].map(([, text]) => text);

  expect(waits).not.toHaveLength(0);
  for (const text of waits) {
    expect(classifyMaestroFailure(`Assertion is false: "${text}" is visible`)).toBe("ambiguous");
  }
});

test("retries a missing element as ambiguous", () => {
  const log = [
    "Waiting for XCTest driver to start...",
    "XCTest driver started",
    "Assertion is false: id: events-profile-button is visible",
  ].join("\n");
  const failureClass = classifyMaestroFailure(log);
  expect(failureClass).toBe("ambiguous");
  expect(shouldRetryMaestroFailure(failureClass, 1)).toBe(true);
});

test("retries an Auth0 web view that never showed the email field", () => {
  expect(classifyMaestroFailure("Element not found: Text matching regex: Email address")).toBe("ambiguous");
});

test("retries when the failed attempt produced no output", () => {
  expect(classifyMaestroFailure("")).toBe("ambiguous");
});

test("does not retry wrong Auth0 credentials", () => {
  const failureClass = classifyMaestroFailure("Wrong email or password");
  expect(failureClass).toBe("clear");
  expect(shouldRetryMaestroFailure(failureClass, 1)).toBe(false);
});

test("does not retry a required-field validation on the Auth0 form", () => {
  expect(classifyMaestroFailure("Password is required")).toBe("clear");
  expect(classifyMaestroFailure("Email is required")).toBe("clear");
});

test("does not retry configuration and account states that a second login will not fix", () => {
  expect(classifyMaestroFailure("Auth0 is not configured. Set EXPO_PUBLIC_AUTH0_DOMAIN")).toBe("clear");
  expect(classifyMaestroFailure("Everglow is finishing it. You can't sign in to this account in the meantime.")).toBe(
    "clear",
  );
  expect(classifyMaestroFailure("Couldn’t save your profile")).toBe("clear");
});

test("does not retry a broken invocation", () => {
  expect(classifyMaestroFailure("pnpm: command not found")).toBe("clear");
  expect(classifyMaestroFailure("No flows found in .maestro")).toBe("clear");
  expect(classifyMaestroFailure("Unknown option: '--nope'")).toBe("clear");
  expect(classifyMaestroFailure("Failed to parse flow login-smoke.yaml")).toBe("clear");
});

test("prefers a clear credential failure over a driver error in the same log", () => {
  const log = "Wrong email or password\njava.net.ConnectException: Connection refused";
  expect(classifyMaestroFailure(log)).toBe("clear");
});

test("does not retry a second time", () => {
  expect(shouldRetryMaestroFailure("flake", 2)).toBe(false);
  expect(shouldRetryMaestroFailure("ambiguous", 2)).toBe(false);
});

test("does not retry the app's sign-in error alert", () => {
  expect(classifyMaestroFailure("Couldn’t sign in")).toBe("clear");
  expect(classifyMaestroFailure("Couldn't sign in")).toBe("clear");
  expect(classifyMaestroFailure('Assertion is false: "Couldn.t sign in" is not visible')).toBe("clear");
});

test.each(["ios", "android"])("the app built for the %s phone tests names the kind of a failed sign-in", (phone) => {
  const workflow = readFileSync(join(__dirname, `../../.github/workflows/${phone}-smoke.yml`), "utf8");
  expect(workflow).toContain('echo "EXPO_PUBLIC_SMOKE_TEST=1"');
});

test("does not retry a Keychain error from an unsigned or misconfigured build", () => {
  const alert = "Unable to retrieve the private key representation from the Keychain. OSStatus: -34018";
  expect(classifyMaestroFailure(alert)).toBe("clear");
  expect(classifyMaestroFailure("OSStatus error -25300")).toBe("clear");
  expect(classifyMaestroFailure("errSecMissingEntitlement")).toBe("clear");
});

test("does not treat Maestro's clear-keychain launch option as a Keychain error", () => {
  expect(classifyMaestroFailure("Launch app with clear state and clear keychain\nAssertion is false")).toBe(
    "ambiguous",
  );
});

// Shapes below match Maestro 2.10 debug output (`commands.json` plus
// `screen-hierarchy/step-NNN-*.json`), with made-up values.
test("finds the screen hierarchy saved for a failed command", () => {
  const commands = [
    { command: { tapOnElement: {} }, metadata: { status: "COMPLETED" } },
    {
      command: { assertConditionCommand: {} },
      metadata: {
        status: "FAILED",
        error: { message: "Assertion is false: id: events-profile-button is visible" },
        artifacts: [
          { type: "SCREEN_HIERARCHY", path: "screen-hierarchy/step-016-assertCondition-events-profile-button.json" },
          { type: "SCREENSHOT", path: "screenshots/step-016-assertCondition-events-profile-button.png" },
        ],
      },
    },
  ];
  expect(failedHierarchyPaths(commands)).toEqual([
    "screen-hierarchy/step-016-assertCondition-events-profile-button.json",
  ]);
});

test("ignores debug files without a failed command", () => {
  expect(failedHierarchyPaths([{ metadata: { status: "COMPLETED", artifacts: [] } }])).toEqual([]);
  expect(failedHierarchyPaths({ not: "an array" })).toEqual([]);
  expect(failedHierarchyPaths(null)).toEqual([]);
});

test("reads the visible text from a screen hierarchy", () => {
  const root = {
    attributes: { bounds: "[0,0][390,844]" },
    children: [
      { attributes: { accessibilityText: "Welcome", text: "Welcome" } },
      { attributes: { text: "Couldn’t sign in" }, children: [] },
      {
        attributes: {
          accessibilityText: "Unable to retrieve the private key representation from the Keychain. OSStatus: -34018",
        },
      },
      { attributes: { text: "OK" } },
      { attributes: { text: " " } },
    ],
  };
  const text = hierarchyText(root);
  expect(text).toEqual([
    "Welcome",
    "Couldn’t sign in",
    "Unable to retrieve the private key representation from the Keychain. OSStatus: -34018",
    "OK",
  ]);
  expect(classifyMaestroFailure(text.join("\n"))).toBe("clear");
});

test("classifies an Auth0 wrong-password page from the hierarchy, which stdout never shows", () => {
  const root = {
    attributes: {},
    children: [
      { attributes: { accessibilityText: "Email address" } },
      { attributes: { text: "Wrong email or password", accessibilityText: "Wrong email or password" } },
    ],
  };
  expect(classifyMaestroFailure("Assertion is false: id: events-profile-button is visible")).toBe("ambiguous");
  expect(classifyMaestroFailure(hierarchyText(root).join("\n"))).toBe("clear");
});

test("returns no text for an empty hierarchy", () => {
  expect(hierarchyText(null)).toEqual([]);
  expect(hierarchyText({ attributes: {} })).toEqual([]);
});

test("retries a run stuck on Auth0's consent page, which the login helper accepts on the next attempt", () => {
  const root = {
    attributes: {},
    children: [
      { attributes: { accessibilityText: "Authorize Everglow Mobile" } },
      { attributes: { text: "Everglow Mobile is requesting access to your dev-tenant account." } },
      { attributes: { text: "Decline" } },
      { attributes: { text: "Accept" } },
    ],
  };
  expect(classifyMaestroFailure(hierarchyText(root).join("\n"))).toBe("ambiguous");
});

describe("a lost emulator", () => {
  const OFFLINE = "Command failed (host:transport:emulator-5554): device offline";
  type Step = [depth: number, status: string, error?: string];
  const steps = (...list: Step[]) =>
    list.map(([depth, status, message], sequenceNumber) => ({
      command: {},
      metadata: { status, depth, sequenceNumber, ...(message && { error: { message } }) },
    }));

  test.each([OFFLINE, "Command failed (host:transport:emulator-5554): device 'emulator-5554' not found"])(
    "is found when the first step that failed got adb's answer: %s",
    (answer) => {
      const commands = steps([0, "COMPLETED"], [0, "FAILED", answer], [1, "FAILED", answer], [0, "FAILED", answer]);
      expect(isLostDevice(commands, "Unknown error")).toBe(true);
    },
  );

  test("is found in the report when the step never ended", () => {
    const commands = steps([0, "COMPLETED"], [0, "RUNNING"], [0, "FAILED", OFFLINE]);
    const died = "maestro.android.DeviceServerDiedException: Device server died during 'takeScreenshot'";
    expect(isLostDevice(commands, `${died}\n\tat maestro.X\nCaused by: java.io.IOException: ${OFFLINE}\n`)).toBe(true);
    expect(isLostDevice(commands, `${died}\n`)).toBe(false);
  });

  test("is not found when another step failed first and the clean-up lost the emulator", () => {
    const commands = steps([0, "FAILED", "Assertion is false: x is visible"], [0, "FAILED", OFFLINE]);
    expect(isLostDevice(commands, "Assertion is false: x is visible")).toBe(false);
  });

  test("does not mind a step that failed and passed when it was tried again", () => {
    const commands = steps(
      [0, "COMPLETED"],
      [1, "FAILED", "Assertion is false: x is visible"],
      [1, "COMPLETED"],
      [0, "WARNED"],
      [0, "FAILED", OFFLINE],
    );
    expect(isLostDevice(commands, "Unknown error")).toBe(true);
  });

  test("is not found in a text that only quotes adb, or without steps", () => {
    expect(isLostDevice(steps([0, "FAILED", `Assertion is false: "${OFFLINE}" is visible`]), "")).toBe(false);
    expect(isLostDevice(steps([0, "COMPLETED"]), OFFLINE)).toBe(false);
    expect(isLostDevice(null, OFFLINE)).toBe(false);
  });
});

describe("running the suite again", () => {
  /** Runs until the suite may not run again, and returns how many attempts that took. */
  const attempts = (failures: MaestroFailureClass[], mayRepeat = true): number => {
    let count = 1;
    while (count < failures.length && runsAgain(failures.slice(0, count), mayRepeat)) count += 1;
    return count;
  };

  test.each<[number, MaestroFailureClass[]]>([
    [2, ["lost-device", "lost-device", "ambiguous"]],
    [3, ["lost-device", "ambiguous", "lost-device", "ambiguous"]],
    [3, ["lost-device", "flake", "ambiguous", "ambiguous"]],
    [3, ["flake", "lost-device", "ambiguous", "ambiguous"]],
    [3, ["flake", "lost-device", "lost-device", "ambiguous"]],
    [2, ["ambiguous", "flake", "lost-device"]],
    [2, ["lost-device", "clear", "ambiguous"]],
    [1, ["clear", "ambiguous"]],
  ])("stops after %i attempts: %j", (count, failures) => {
    expect(attempts(failures)).toBe(count);
  });

  test("stops after a lost emulator that is not back, or when the app crashed", () => {
    expect(attempts(["lost-device", "ambiguous"], false)).toBe(1);
  });
});
