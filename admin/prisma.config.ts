import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// The Prisma commands run outside Next.js, which reads this file for the dashboard. A variable already set wins.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

/** Without this, the migration commands encrypt but accept any server's certificate, whatever sslmode says. */
const checkingCertificates = (url: string) => {
  const checked = new URL(url);
  if (checked.searchParams.has("sslmode")) checked.searchParams.set("sslaccept", "strict");
  return checked.toString();
};

const url = process.env.WORK_DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Making the client needs no database, so an install works without one.
  datasource: { url: url ? checkingCertificates(url) : undefined },
});
