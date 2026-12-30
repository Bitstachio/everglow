#!/usr/bin/env node

/**
 * Runs the iOS login smoke once, then retries once when the failure is a flake
 * or ambiguous. See `run-maestro-smoke.ts` and `mobile/docs/smoke-tests.md`.
 */

import { pathToFileURL } from "node:url";

import { iosCrashFinder } from "./ios-crash-reports";
import { runMaestroSmoke } from "./run-maestro-smoke";

const main = (): Promise<void> =>
  runMaestroSmoke({
    npmScript: "test:e2e:login:ios",
    suite: "Smoke test: iOS",
    deviceKind: "Simulator",
    device: process.env.SIM_NAME,
    runtime: process.env.SIM_RUNTIME_USED,
    artifact: process.env.MAESTRO_ARTIFACT_NAME,
    // Whole seconds: some file systems store coarse mtimes.
    findCrashes: iosCrashFinder("social.everglow.app", Math.floor(Date.now() / 1000) * 1000),
    // macOS wrote some reports 32 seconds after the crash.
    lateCrashMs: 40_000,
  });

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
