import type { ConfigContext, ExpoConfig } from "expo/config";
import type { ExportedConfig, ExportedConfigWithProps, Mod } from "expo/config-plugins";
import { expo as appJson } from "./app.json";

// Lets Node read TypeScript; Jest already does.
jest.mock("tsx/cjs", () => ({}), { virtual: true });
// Reads iPhone files, which nothing here needs. Jest cannot load it.
jest.mock("plist", () => ({}));

const COMPLETE = {
  EXPO_PUBLIC_API_URL: "https://api.example.com",
  EXPO_PUBLIC_AUTH0_DOMAIN: "tenant.us.auth0.com",
  EXPO_PUBLIC_AUTH0_CLIENT_ID: "client-id",
  EXPO_PUBLIC_AUTH0_AUDIENCE: "https://api.example.com",
};
type Settings = Partial<Record<keyof typeof COMPLETE, string>>;

const original = { ...process.env };

/** What is in the project's folder. */
let mockFiles: string[] = [];
jest.mock("fs", () => ({
  ...jest.requireActual<object>("fs"),
  existsSync: (path: string) => mockFiles.includes(path),
}));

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
    config = createConfig({ config: appJson, projectRoot: "/mobile" } as unknown as ConfigContext);
  });
  return config!;
};

const readRelease = (settings: Settings) => () => readConfig("production", settings);

type GradleFile = { contents: string };

/** What expo prebuild makes of the Android app's build.gradle. */
const prebuildGradle = async (config: ExpoConfig, contents: string): Promise<string> => {
  const change = (config as ExportedConfig).mods?.android?.appBuildGradle as Mod<GradleFile> | undefined;
  if (!change) return contents;
  const props = { ...config, modRequest: {}, modResults: { contents } };
  return (await change(props as unknown as ExportedConfigWithProps<GradleFile>)).modResults.contents;
};

afterEach(() => {
  process.env = { ...original };
  mockFiles = [];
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

describe("push", () => {
  it("gives Android the white mark and its colour for a notification", () => {
    expect(readRelease(COMPLETE)().plugins).toContainEqual([
      "expo-notifications",
      { icon: "./assets/images/notification-icon.png", color: "#E11D48" },
    ]);
  });

  it("knows the Expo project in a release build, where the app looks for it", () => {
    expect(readRelease(COMPLETE)()).toMatchObject({
      owner: "everglow-app",
      extra: { eas: { projectId: "7b3f5832-18b8-4556-9782-932db800657f" } },
    });
  });

  it("builds for Android without the Firebase file, and keeps the other settings", () => {
    const { android } = readRelease(COMPLETE)();
    expect(android).not.toHaveProperty("googleServicesFile");
    expect(android).toEqual(appJson.android);
  });

  it("uses the Firebase file when it is there", () => {
    mockFiles = ["/mobile/google-services.json"];
    expect(readRelease(COMPLETE)().android).toEqual({
      ...appJson.android,
      googleServicesFile: "./google-services.json",
    });
  });

  it("stops only an app bundle for Google Play that was made without the Firebase file", async () => {
    const config = readRelease(COMPLETE)();
    const gradle = await prebuildGradle(config, "android {\n}\n");

    expect(gradle).toContain(
      'if (graph.hasTask("${project.path}:packageReleaseBundle") && !plugins.hasPlugin("com.google.gms.google-services"))',
    );
    expect(gradle).toMatch(
      /throw new GradleException\(".*google-services\.json was not in mobile\/.*Firebase project.*In mobile\/, run pnpm exec expo prebuild.*"\)/,
    );
    // A second prebuild leaves one check, not two.
    expect(await prebuildGradle(config, gradle)).toBe(gradle);
  });
});

it.each(["development", "test"])("needs no settings in %s", (nodeEnv) => {
  expect(() => readConfig(nodeEnv, {})).not.toThrow();
});
