#!/usr/bin/env node

/**
 * Runs the iOS login smoke once, then retries once when the failure is a flake
 * or ambiguous. See `run-maestro-smoke.ts` and `mobile/docs/mac-smoke.md`.
 */

import { pathToFileURL } from "node:url";

import { runMaestroSmoke } from "./run-maestro-smoke";

const main = (): Promise<void> =>
  runMaestroSmoke({
    npmScript: "test:e2e:login:ios",
    suite: "Phone test: iPhone",
    deviceKind: "Simulator",
    device: process.env.SIM_NAME,
    runtime: process.env.SIM_RUNTIME_USED,
    artifact: process.env.MAESTRO_ARTIFACT_NAME,
  });

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
