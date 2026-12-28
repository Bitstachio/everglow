import { z } from "zod";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Sign-in cookies and access tokens travel over these addresses, so plain http is for your own machine only. */
const secureUrl = z.url({ protocol: /^https?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" || LOCAL_HOSTS.has(hostname);
});

/** The tracker's database. Away from your own machine it must encrypt and check who it is talking to. */
const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const { hostname, searchParams } = new URL(value);
  return LOCAL_HOSTS.has(hostname) || searchParams.get("sslmode") === "verify-full";
});

/** Every variable the server needs. Add one here, in .env.example and in the README in the same change. */
const envSchema = z.object({
  APP_BASE_URL: secureUrl.refine((value) => URL.canParse(value) && new URL(value).pathname === "/"),
  AUTH0_AUDIENCE: z.string().min(1),
  AUTH0_CLIENT_ID: z.string().min(1),
  AUTH0_CLIENT_SECRET: z.string().min(1),
  AUTH0_DOMAIN: z.hostname(),
  AUTH0_SECRET: z.string().regex(/^[0-9a-f]{64}$/i),
  EVERGLOW_API_URL: secureUrl,
  // Optional, and empty means missing: without it everything but the tracker works.
  WORK_DATABASE_URL: z.preprocess((value) => value || undefined, databaseUrl.optional()),
});

export type Env = z.infer<typeof envSchema>;

/** Returns the checked variables, or throws naming each bad one. Never prints a value: some are secrets. */
export const readEnv = (source: Record<string, string | undefined>): Env => {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  throw new Error(`Missing or invalid environment variables: ${names.join(", ")}. See .env.example.`);
};

let env: Env | undefined;

/** The server's variables, checked on first use: a build has none and must not need them. */
export const getEnv = (): Env => (env ??= readEnv(process.env));
