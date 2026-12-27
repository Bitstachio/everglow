import { parseEnv, validateEnv } from "./env";

const valid = {
  DATABASE_URL: "postgresql://everglow:everglow@localhost:5433/everglow",
  AUTH0_DOMAIN: "tenant.us.auth0.com",
  AUTH0_AUDIENCE: "https://api.example.com",
  AUTH0_NATIVE_CLIENT_ID: "native-client-id",
  AWS_S3_BUCKET: "everglow-photos-dev",
} as const;

describe("parseEnv", () => {
  it("defaults AWS_REGION when unset", () => {
    expect(parseEnv({ ...valid }).AWS_REGION).toBe("us-east-1");
  });

  it("allows missing AWS access keys", () => {
    expect(parseEnv({ ...valid }).AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(parseEnv({ ...valid }).AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it("keeps provided values", () => {
    expect(
      parseEnv({
        ...valid,
        AWS_REGION: "eu-west-1",
        AWS_ACCESS_KEY_ID: "AKIAtest",
        AWS_SECRET_ACCESS_KEY: "secret",
      }),
    ).toEqual({
      ...valid,
      AWS_REGION: "eu-west-1",
      AWS_ACCESS_KEY_ID: "AKIAtest",
      AWS_SECRET_ACCESS_KEY: "secret",
    });
  });

  it("rejects missing required values", () => {
    expect(() => parseEnv({})).toThrow(/Invalid API env:.*DATABASE_URL/s);
    expect(() => parseEnv({ ...valid, AUTH0_DOMAIN: "" })).toThrow(/Invalid API env:.*AUTH0_DOMAIN/s);
    expect(() => parseEnv({ ...valid, AWS_S3_BUCKET: "" })).toThrow(/Invalid API env:.*AWS_S3_BUCKET/s);
  });

  it("starts without the dashboard's client id, and reads an empty one as none", () => {
    expect(parseEnv({ ...valid }).AUTH0_ADMIN_CLIENT_ID).toBeUndefined();
    expect(parseEnv({ ...valid, AUTH0_ADMIN_CLIENT_ID: "" }).AUTH0_ADMIN_CLIENT_ID).toBeUndefined();
  });

  it("keeps the dashboard's client id, and refuses the mobile app's in its place", () => {
    expect(parseEnv({ ...valid, AUTH0_ADMIN_CLIENT_ID: "dashboard-id" }).AUTH0_ADMIN_CLIENT_ID).toBe("dashboard-id");
    expect(() => parseEnv({ ...valid, AUTH0_ADMIN_CLIENT_ID: valid.AUTH0_NATIVE_CLIENT_ID })).toThrow(
      /Invalid API env:.*AUTH0_ADMIN_CLIENT_ID/s,
    );
  });

  it.each([
    ["a malformed AUTH0_DOMAIN", "AUTH0_DOMAIN", "https://tenant.auth0.com"],
    ["an unknown NODE_ENV", "NODE_ENV", "prod"],
  ])("refuses a malformed AUTH0_DOMAIN and an unknown NODE_ENV at boot: %s", (_case, name, value) => {
    expect(() => parseEnv({ ...valid, [name]: value })).toThrow(new RegExp(`Invalid API env:.*${name}`, "s"));
  });

  it("accepts a custom-domain host and each known NODE_ENV, or none", () => {
    expect(parseEnv({ ...valid, AUTH0_DOMAIN: "login.everglow.app" }).AUTH0_DOMAIN).toBe("login.everglow.app");
    for (const NODE_ENV of ["development", "production", "test"]) {
      expect(parseEnv({ ...valid, NODE_ENV, APP_ENV: "development" }).NODE_ENV).toBe(NODE_ENV);
    }
    expect(parseEnv({ ...valid }).NODE_ENV).toBeUndefined();
    expect(parseEnv({ ...valid, NODE_ENV: "" }).NODE_ENV).toBeUndefined();
  });

  it("needs APP_ENV with NODE_ENV=production, and not otherwise", () => {
    for (const APP_ENV of [undefined, ""]) {
      expect(() => parseEnv({ ...valid, NODE_ENV: "production", APP_ENV })).toThrow(/Invalid API env:.*APP_ENV/s);
      expect(parseEnv({ ...valid, NODE_ENV: "development", APP_ENV }).APP_ENV).toBeUndefined();
      expect(parseEnv({ ...valid, APP_ENV }).APP_ENV).toBeUndefined();
    }
  });

  it("accepts each known APP_ENV and refuses any other", () => {
    for (const APP_ENV of ["development", "staging", "production"]) {
      expect(parseEnv({ ...valid, NODE_ENV: "production", APP_ENV }).APP_ENV).toBe(APP_ENV);
    }
    expect(() => parseEnv({ ...valid, APP_ENV: "prod" })).toThrow(/Invalid API env:.*APP_ENV/s);
  });

  it.each([
    ["a trailing slash", "tenant.us.auth0.com/"],
    ["a path", "tenant.us.auth0.com/oauth"],
    ["a single label", "localhost"],
  ])("refuses an AUTH0_DOMAIN with %s", (_case, AUTH0_DOMAIN) => {
    expect(() => parseEnv({ ...valid, AUTH0_DOMAIN })).toThrow(/Invalid API env:.*AUTH0_DOMAIN/s);
  });
});

describe("validateEnv", () => {
  it("merges parsed boot env onto the full config object", () => {
    const result = validateEnv({
      ...valid,
      LOG_LEVEL: "debug",
      PHOTO_ORPHAN_RECONCILER_ENABLED: "false",
    });

    expect(result.DATABASE_URL).toBe(valid.DATABASE_URL);
    expect(result.AWS_REGION).toBe("us-east-1");
    expect(result.LOG_LEVEL).toBe("debug");
    expect(result.PHOTO_ORPHAN_RECONCILER_ENABLED).toBe("false");
  });
});
