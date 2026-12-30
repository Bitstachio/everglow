import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MOBILE = path.join(__dirname, "../..");
export const PREVIEW = path.join(MOBILE, ".preview");
export const BUILD = path.join(PREVIEW, "build");

// The export is a release build, which needs these. The preview uses none of them: see stand-ins/env.js.
const MADE_UP_SETTINGS = {
  EXPO_PUBLIC_API_URL: "https://api.example.com",
  EXPO_PUBLIC_AUTH0_DOMAIN: "example.com",
  EXPO_PUBLIC_AUTH0_CLIENT_ID: "preview",
  EXPO_PUBLIC_AUTH0_AUDIENCE: "https://api.example.com",
};

/** Builds this checkout for a browser, with the stand-ins, into .preview/build. */
export const build = () => {
  rmSync(BUILD, { recursive: true, force: true });
  const { status } = spawnSync("expo", ["export", "--platform", "web", "--output-dir", BUILD], {
    cwd: MOBILE,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      ...MADE_UP_SETTINGS,
      CI: "1",
      EXPO_NO_DOTENV: "1",
      EXPO_NO_TELEMETRY: "1",
      EXPO_OFFLINE: "1",
      EXPO_OVERRIDE_METRO_CONFIG: path.join(__dirname, "metro.config.js"),
    },
  });
  if (status !== 0) throw new Error("The build failed");

  // The app names a font by its file, as native builds do. On a phone a rem is 14 px, a text field has
  // no focus ring, and it shrinks to fit its row.
  const fonts = path.join(MOBILE, "assets/fonts");
  const files = readdirSync(fonts, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ttf"));
  mkdirSync(path.join(BUILD, "fonts"));
  const faces = files.map((file) => {
    const name = path.basename(file);
    copyFileSync(path.join(fonts, file), path.join(BUILD, "fonts", name));
    return `@font-face{font-family:"${path.parse(name).name}";src:url(/fonts/${name})}`;
  });
  const css = `${faces.join("")}
html{font-size:14px}
*{touch-action:none}
input,textarea{min-width:0;caret-animation:manual}
input:focus,textarea:focus{outline:none!important}
div:has(>div[style*=film-grain]){width:100%!important;height:100%!important}`;
  const page = path.join(BUILD, "index.html");
  writeFileSync(page, readFileSync(page, "utf8").replace("</head>", `<style>${css}</style></head>`));
};
