import type { ConfigContext, ExpoConfig } from "expo/config";

// Lets Node read TypeScript; Jest already does.
jest.mock("tsx/cjs", () => ({}), { virtual: true });

const COMPLETE = {
  EXPO_PUBLIC_API_URL: "https://api.example.com",
  EXPO_PUBLIC_AUTH0_DOMAIN: "tenant.us.auth0.com",
  EXPO_PUBLIC_AUTH0_CLIENT_ID: "client-id",
  EXPO_PUBLIC_AUTH0_AUDIENCE: "https://api.example.com",
};
type Settings = Partial<Record<keyof typeof COMPLETE, string>>;

const original = { ...process.env };

/** Reads app.config.ts as a build does: the settings are already in the environment. */
const readConfig = (nodeEnv: string, settings: Settings): ExpoConfig => {
  process.env = { ...original, NODE_ENV: nodeEnv } as NodeJS.ProcessEnv;
  for (const name of Object.keys(COMPLETE)) delete process.env[name];
  Object.assign(process.env, settings);

  let config: ExpoConfig | undefined;
  jest.isolateModules(() => {
    const { default: createConfig } = jest.requireActual<{ default: (context: ConfigContext) => ExpoConfig }>(
      "./app.config",
    );
    config = createConfig({ config: { name: "Everglow", slug: "everglow" } } as ConfigContext);
  });
  return config!;
};

const readRelease = (settings: Settings) => () => readConfig("production", settings);

afterEach(() => {
  process.env = { ...original };
});

describe("a release build", () => {
  it("is made with every setting there", () => {
    expect(readRelease(COMPLETE)().plugins).toContainEqual([
      "react-native-auth0",
      { domain: "tenant.us.auth0.com", customScheme: "everglowmobile" },
    ]);
  });

  it("names every setting that is missing", () => {
    expect(readRelease({})).toThrow(
      /EXPO_PUBLIC_API_URL.*EXPO_PUBLIC_AUTH0_DOMAIN.*EXPO_PUBLIC_AUTH0_CLIENT_ID.*EXPO_PUBLIC_AUTH0_AUDIENCE/s,
    );
  });

  it.each(["EXPO_PUBLIC_AUTH0_DOMAIN", "EXPO_PUBLIC_AUTH0_CLIENT_ID", "EXPO_PUBLIC_AUTH0_AUDIENCE"] as const)(
    "names only %s when that one is blank",
    (name) => {
      const others = Object.keys(COMPLETE).filter((other) => other !== name);
      let message = "";
      try {
        readRelease({ ...COMPLETE, [name]: "  " })();
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain(name);
      for (const other of others) expect(message).not.toContain(other);
    },
  );

  it.each([
    "http://api.example.com",
    "https://localhost:3000",
    "https://api.localhost",
    "https://localhost.",
    "https://my-mac.local",
    "https://127.0.0.1",
    "https://0.0.0.0",
    "https://10.0.2.2:3000",
    "https://172.16.0.4",
    "https://192.168.1.100:3000",
    "https://169.254.1.1",
    "https://[::1]:3000",
    "https://[fd00::1]",
    "https://[fe80::1]",
  ])("refuses %s as the API", (url) => {
    expect(readRelease({ ...COMPLETE, EXPO_PUBLIC_API_URL: url })).toThrow(/EXPO_PUBLIC_API_URL/);
  });

  it.each(["https://api.example.com/", "https://172.32.0.1", "https://fda.example.com", "https://10.example.com"])(
    "takes %s as the API",
    (url) => {
      expect(readRelease({ ...COMPLETE, EXPO_PUBLIC_API_URL: url })).not.toThrow();
    },
  );
});

it.each(["development", "test"])("needs no settings in %s", (nodeEnv) => {
  expect(() => readConfig(nodeEnv, {})).not.toThrow();
});
