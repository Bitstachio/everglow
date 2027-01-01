import { transformFileSync } from "@babel/core";
import { AUTH0_CUSTOM_SCHEME, parseEnv } from "./env";

describe("parseEnv", () => {
  it("defaults the API URL and password-change result when unset", () => {
    expect(parseEnv({})).toEqual({
      EXPO_PUBLIC_API_URL: "http://localhost:3000",
      EXPO_PUBLIC_AUTH0_DOMAIN: "",
      EXPO_PUBLIC_AUTH0_CLIENT_ID: "",
      EXPO_PUBLIC_AUTH0_AUDIENCE: "",
      EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL: `${AUTH0_CUSTOM_SCHEME}://password-change/result`,
    });
  });

  it("treats empty strings like unset for URL fields", () => {
    expect(
      parseEnv({
        EXPO_PUBLIC_API_URL: "",
        EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL: "",
      }).EXPO_PUBLIC_API_URL,
    ).toBe("http://localhost:3000");
  });

  it("keeps provided Auth0 and API values", () => {
    expect(
      parseEnv({
        EXPO_PUBLIC_API_URL: "https://api.example.com",
        EXPO_PUBLIC_AUTH0_DOMAIN: "tenant.us.auth0.com",
        EXPO_PUBLIC_AUTH0_CLIENT_ID: "client-id",
        EXPO_PUBLIC_AUTH0_AUDIENCE: "https://api.example.com",
        EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL: "everglowmobile://password-change/result",
      }),
    ).toEqual({
      EXPO_PUBLIC_API_URL: "https://api.example.com",
      EXPO_PUBLIC_AUTH0_DOMAIN: "tenant.us.auth0.com",
      EXPO_PUBLIC_AUTH0_CLIENT_ID: "client-id",
      EXPO_PUBLIC_AUTH0_AUDIENCE: "https://api.example.com",
      EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL: "everglowmobile://password-change/result",
    });
  });

  it("rejects a malformed API URL", () => {
    expect(() => parseEnv({ EXPO_PUBLIC_API_URL: "not-a-url" })).toThrow(
      /Invalid mobile public env:.*EXPO_PUBLIC_API_URL/s,
    );
  });

  it("rejects a malformed password-change result URL", () => {
    expect(() => parseEnv({ EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL: "not-a-url" })).toThrow(
      /Invalid mobile public env:.*EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL/s,
    );
  });
});

describe("env in a release build", () => {
  const names = [
    "EXPO_PUBLIC_API_URL",
    "EXPO_PUBLIC_AUTH0_DOMAIN",
    "EXPO_PUBLIC_AUTH0_CLIENT_ID",
    "EXPO_PUBLIC_AUTH0_AUDIENCE",
    "EXPO_PUBLIC_AUTH0_PASSWORD_CHANGE_RESULT_URL",
    "EXPO_PUBLIC_SMOKE_TEST",
  ];
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
  });

  // `process.env` is empty on a phone: whatever the build did not write into the code is lost.
  it("has every value written into the code", () => {
    for (const name of names) process.env[name] = `built-in ${name}`;

    const code = transformFileSync("lib/env.ts", {
      babelrc: false,
      configFile: false,
      presets: ["babel-preset-expo"],
      caller: { name: "metro", platform: "ios", isDev: false } as never,
    })?.code;

    for (const name of names) expect(code).toContain(`built-in ${name}`);
    expect(code).not.toContain("process.env");
  });
});
