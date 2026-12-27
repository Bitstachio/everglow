import { z } from "zod";

const emptyToUndefined = (value: unknown): unknown => {
  if (value === undefined || value === null || value === "") return undefined;
  return value;
};

const nonEmptyString = z.string().min(1);

/**
 * The tenant's host name, e.g. `tenant.auth0.com`. The issuer is built as
 * `https://${domain}/`, so a pasted URL or a trailing slash would boot and then
 * refuse every token.
 */
const hostName = z.string().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i, {
  message: "must be a bare host name such as tenant.auth0.com, with no scheme or path",
});

/**
 * Process env the API needs to boot. Matches the Required section of
 * .env.example. Optional feature flags and credentials stay outside this
 * schema and keep being read by the per-domain config factories.
 *
 * AWS access keys are optional so a task role / default credential chain can
 * run without static keys (see staging Copilot). The bucket and region are not.
 */
const envSchema = z
  .object({
    DATABASE_URL: nonEmptyString,
    AUTH0_DOMAIN: hostName,
    AUTH0_AUDIENCE: nonEmptyString,
    AUTH0_NATIVE_CLIENT_ID: nonEmptyString,
    // Optional: the dashboard has no Auth0 application everywhere yet, and requiring it would stop those deploys.
    AUTH0_ADMIN_CLIENT_ID: z.preprocess(emptyToUndefined, nonEmptyString.optional()),
    AWS_REGION: z.preprocess(emptyToUndefined, nonEmptyString.default("us-east-1")),
    AWS_S3_BUCKET: nonEmptyString,
    AWS_ACCESS_KEY_ID: z.preprocess(emptyToUndefined, nonEmptyString.optional()),
    AWS_SECRET_ACCESS_KEY: z.preprocess(emptyToUndefined, nonEmptyString.optional()),
    // Production turns debug logging off and never serves Swagger, so a typo must not boot as "not production".
    // Left unset, it still means development (local runs).
    NODE_ENV: z.preprocess(emptyToUndefined, z.enum(["development", "production", "test"]).optional()),
    // Which deployment this is, for the `env` on every log line. NODE_ENV can't say: staging runs as production too.
    APP_ENV: z.preprocess(emptyToUndefined, z.enum(["development", "staging", "production"]).optional()),
  })
  // Without it, a deployed copy's logs couldn't be told from another environment's, so it must not boot.
  .refine((env) => env.NODE_ENV !== "production" || env.APP_ENV !== undefined, {
    path: ["APP_ENV"],
    message: "must be development, staging or production when NODE_ENV is production",
  })
  // The two clients open different routes, so one id for both would open /admin to every phone.
  .refine((env) => env.AUTH0_ADMIN_CLIENT_ID !== env.AUTH0_NATIVE_CLIENT_ID, {
    path: ["AUTH0_ADMIN_CLIENT_ID"],
    message: "must be the dashboard's own client, not the mobile app's (AUTH0_NATIVE_CLIENT_ID)",
  });

type Env = z.infer<typeof envSchema>;

export const parseEnv = (raw: Record<string, unknown>): Env => {
  const result = envSchema.safeParse({
    DATABASE_URL: raw.DATABASE_URL,
    AUTH0_DOMAIN: raw.AUTH0_DOMAIN,
    AUTH0_AUDIENCE: raw.AUTH0_AUDIENCE,
    AUTH0_NATIVE_CLIENT_ID: raw.AUTH0_NATIVE_CLIENT_ID,
    AUTH0_ADMIN_CLIENT_ID: raw.AUTH0_ADMIN_CLIENT_ID,
    AWS_REGION: raw.AWS_REGION,
    AWS_S3_BUCKET: raw.AWS_S3_BUCKET,
    AWS_ACCESS_KEY_ID: raw.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: raw.AWS_SECRET_ACCESS_KEY,
    NODE_ENV: raw.NODE_ENV,
    APP_ENV: raw.APP_ENV,
  });

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid API env: ${details}`);
  }

  return result.data;
};

/**
 * Nest ConfigModule `validate` hook. Parses the required boot env, then merges
 * it back so optional keys ConfigService / dotenv already loaded are kept.
 */
export const validateEnv = (config: Record<string, unknown>): Record<string, unknown> => {
  const env = parseEnv(config);
  return { ...config, ...env };
};
