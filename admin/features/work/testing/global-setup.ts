import { execFileSync } from "node:child_process";
import { PrismaPg } from "@prisma/adapter-pg";
import type { TestProject } from "vitest/node";
import { PrismaClient } from "@/features/work/generated/client";

/** The database compose.yaml starts. The tests make their own beside it, so your local issues are safe. */
const LOCAL_SERVER = "postgresql://work:work@127.0.0.1:5434/postgres";

declare module "vitest" {
  interface ProvidedContext {
    workDatabaseUrl: string;
  }
}

/** Builds an empty test database from the migrations, once per run. */
const setup = async (project: TestProject) => {
  const server = new URL(process.env.WORK_TEST_SERVER_URL ?? LOCAL_SERVER);
  if (!["localhost", "127.0.0.1"].includes(server.hostname)) {
    throw new Error("The database tests delete everything they find, so they only run on this machine.");
  }

  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: server.toString() }) });
  await admin.$executeRaw`DROP DATABASE IF EXISTS work_test WITH (FORCE)`;
  // Everything runs as someone whose clock isn't UTC, because a host may set up its users that way.
  await admin.$executeRaw`DROP ROLE IF EXISTS work_test`;
  await admin.$executeRaw`CREATE ROLE work_test LOGIN PASSWORD 'work_test'`;
  await admin.$executeRaw`ALTER ROLE work_test SET timezone TO 'America/Toronto'`;
  await admin.$executeRaw`CREATE DATABASE work_test OWNER work_test`;
  await admin.$disconnect();

  const url = new URL(server);
  url.pathname = "/work_test";
  url.username = "work_test";
  url.password = "work_test";
  execFileSync("node_modules/.bin/prisma", ["migrate", "deploy"], {
    env: { ...process.env, WORK_DATABASE_URL: url.toString() },
    stdio: ["ignore", "ignore", "inherit"],
  });
  project.provide("workDatabaseUrl", url.toString());
};

export default setup;
