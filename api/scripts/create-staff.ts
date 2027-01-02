/**
 * Adds someone to the Staff table. It asks before it saves, and never changes
 * someone who is there already.
 *
 * Usage (from api/, against the database in .env, or in DATABASE_URL when set):
 *   pnpm run staff:create --auth-id "google-oauth2|1234567890" --name "Alex Smith" --role ADMIN
 *
 * The Auth0 id is in Auth0 under User Management > Users, once they have tried
 * to sign in to the dashboard. api/docs/moderation-runbook.md has the steps.
 */

import { PrismaPg } from "@prisma/adapter-pg";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { PrismaClient } from "../generated/prisma/client";
import { checkNewStaff, createStaff } from "../src/staff/create-staff";

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: { "auth-id": { type: "string" }, name: { type: "string" }, role: { type: "string" } },
  });
  const staff = checkNewStaff({ providerSub: values["auth-id"], name: values.name, role: values.role });

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Missing required environment variable: DATABASE_URL");
  // Never the whole address: it has the password.
  const { host, pathname } = new URL(connectionString);

  console.log(`Name:      ${staff.name}`);
  console.log(`Role:      ${staff.role}`);
  console.log(`Auth0 id:  ${staff.providerSub}`);
  console.log(`Database:  ${pathname.slice(1)} on ${host}`);

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await terminal.question('Type "yes" to add them: ');
  terminal.close();
  if (answer.trim().toLowerCase() !== "yes") {
    console.log("Nothing was saved.");
    return;
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const { id } = await createStaff(prisma, staff);
    console.log(`Added ${staff.name}, with the staff id ${id}.`);
  } finally {
    await prisma.$disconnect();
  }
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
