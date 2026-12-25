import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser } from "puppeteer-core";

import { App, FRAME, type Start } from "./app";

export type Scenario = Start & {
  /** Gets to the screen. Not recorded. */
  setup?: (app: App) => Promise<void>;
  /** What the video shows. Leave it out when only pictures are needed. */
  play?: (app: App) => Promise<void>;
};
export type Side = { label: string; build: string };

const ffmpeg = (...args: string[]) => {
  const { status } = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (status !== 0) throw new Error("ffmpeg failed");
};

/** Runs a scenario on one build: pictures as <folder>/<name>.png, and the video as an exact copy of each frame. */
const runSide = async (browser: Browser, scenario: Scenario, side: Side, folder: string, video: string) => {
  const app = await App.start(browser, side.build, folder, scenario);
  try {
    await scenario.setup?.(app);
    if (scenario.play) {
      const input = ["-f", "image2pipe", "-framerate", String(1000 / FRAME), "-c:v", "png", "-i", "-"];
      const encoder = spawn("ffmpeg", ["-v", "error", "-y", ...input, "-c:v", "libx264rgb", "-qp", "0", video], {
        stdio: ["pipe", "ignore", "inherit"],
      });
      const done = once(encoder, "close");
      await app.record(async () => {
        const frame = await app.page.screenshot({ optimizeForSpeed: true });
        if (!encoder.stdin.write(frame)) await once(encoder.stdin, "drain");
      });
      try {
        await scenario.play(app);
      } finally {
        encoder.stdin.end();
        await done;
      }
    }
  } finally {
    for (const problem of app.problems) console.log([side.label, problem].filter(Boolean).join(": "));
    await app.stop();
  }
};

/** The names above a before and after, as a picture. */
const drawNames = async (browser: Browser, sides: Side[], width: number, file: string) => {
  const page = await browser.newPage();
  await page.setViewport({ width: width * sides.length, height: 40, deviceScaleFactor: 2 });
  const names = sides.map(({ label }) => `<div style="width:${width}px">${label}</div>`).join("");
  await page.setContent(
    `<body style="margin:0;display:flex;background:#f4f4f5;font:700 18px/40px system-ui;text-align:center">${names}</body>`,
  );
  writeFileSync(file, await page.screenshot());
  await page.close();
};

/** Makes an MP4 to watch and a GIF for a pull request, with two sides next to each other. */
const encode = async (browser: Browser, sides: Side[], videos: string[], width: number, out: string) => {
  const files = [...videos];
  let picture = "[0:v]copy";
  if (sides.length > 1) {
    files.push(`${out}-names.png`);
    await drawNames(browser, sides, width, `${out}-names.png`);
    picture = "[0:v][1:v]hstack[row];[2:v][row]vstack";
  }
  const inputs = files.flatMap((file) => ["-i", file]);
  const mp4 = ["-c:v", "libx264", "-movflags", "+faststart", `${out}.mp4`];
  ffmpeg(...inputs, "-filter_complex", `${picture},format=yuv420p`, ...mp4);
  const colors = "split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none:diff_mode=rectangle";
  ffmpeg(...inputs, "-filter_complex", `${picture},${colors}`, `${out}.gif`);
  for (const file of files) rmSync(file);
};

/** Leaves the pictures and the video in <out>, with a folder for each side when there are two. */
export const run = async (browser: Browser, scenario: Scenario, sides: Side[], out: string) => {
  if (scenario.play && spawnSync("ffmpeg", ["-version"]).error) throw new Error("Recording needs ffmpeg");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const videos = sides.map((_, i) => path.join(out, `side-${i}.mkv`));
  await Promise.all(
    sides.map((side, i) => runSide(browser, scenario, side, path.join(out, side.label.toLowerCase()), videos[i])),
  );
  if (scenario.play) await encode(browser, sides, videos, scenario.size?.width ?? 390, path.join(out, "video"));
};
