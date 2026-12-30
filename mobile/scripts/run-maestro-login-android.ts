#!/usr/bin/env node

/**
 * Runs the Android login smoke once, then retries once when the failure is a
 * flake or ambiguous. See `run-maestro-smoke.ts` and `mobile/docs/smoke-tests.md`.
 */

import { pathToFileURL } from "node:url";

import { androidCrashFinder } from "./android-crash-events";
import { androidDeviceLoss } from "./android-device-loss";
import { runMaestroSmoke } from "./run-maestro-smoke";

const main = (): Promise<void> =>
  runMaestroSmoke({
    npmScript: "test:e2e:login:android",
    suite: "Smoke test: Android",
    deviceKind: "Emulator",
    device: process.env.ANDROID_AVD_PROFILE,
    runtime: process.env.ANDROID_API_LEVEL ? `Android API ${process.env.ANDROID_API_LEVEL}` : undefined,
    artifact: process.env.MAESTRO_ARTIFACT_NAME,
    findCrashes: androidCrashFinder("social.everglow.app"),
    deviceLoss: androidDeviceLoss(),
  });

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
