import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import puppeteer, { type Browser, type HTTPRequest, type Page } from "puppeteer-core";

import type { ApiErrorDto } from "../../lib/api/generated/types.gen";
import { type Answer, type Api, defaultApi } from "./api";
import { drawPhoto, NOW, type World, world } from "./data";

declare global {
  // Set by clock.js and the stand-ins.
  var __startClock: (start: number) => Clock;
  var __preview: { signedIn: boolean; notifications: string; clock: Clock; pickDay?: (day: string) => void };
  var __router: { push: (href: string) => void; back: () => void };
}
type Clock = { stop: () => Promise<void>; move: (ms: number) => Promise<void>; settle: () => Promise<void> };

export type Start = {
  /** Default true. */
  signedIn?: boolean;
  /** Changes to the made-up people, events and photos in data.ts. */
  world?: Partial<World>;
  /** Answers before the default API does. Return undefined to leave a request to it. */
  api?: Api;
  /** What the phone says about notifications. Default "refused": for good, so the app can't ask. */
  notifications?: "allowed" | "refused" | "notAsked";
  /** Where the app opens; "/" by default. */
  path?: string;
  /** The screen, in points; an iPhone's 390 x 844 by default. */
  size?: { width: number; height: number };
};

const ORIGIN = "http://127.0.0.1:8791";
export const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".ttf": "font/ttf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};
const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
/** One picture of a recording per this many ms of the app's clock. */
export const FRAME = 50;
/** How long an answer of the API takes in a recording. */
const ANSWER = 250;
const SPLASH = 2000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opens Chrome with no way out to the internet, and closes it again. */
export const withBrowser = async <T>(run: (browser: Browser) => Promise<T>) => {
  const executablePath = CHROME.find((file) => file && existsSync(file));
  if (!executablePath) throw new Error("Google Chrome was not found. Set CHROME_PATH.");
  const userDataDir = mkdtempSync(path.join(tmpdir(), "everglow-preview-"));
  const browser = await puppeteer.launch({
    executablePath,
    userDataDir,
    args: ["--hide-scrollbars", "--lang=en-CA", "--no-first-run", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    return await run(browser);
  } finally {
    await browser.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
};

/** The app in one browser page. Finds things as a person does: by their label or their words. */
export class App {
  /** Things to look at: errors of the app, requests nobody answers, requests that wanted to leave. */
  readonly problems = new Set<string>();
  private readonly held: { at: number; send: () => void }[] = [];
  private elapsed = 0;
  private onFrame?: () => Promise<void>;

  private constructor(
    readonly page: Page,
    private readonly folder: string,
  ) {}

  static start = async (browser: Browser, build: string, folder: string, start: Start = {}) => {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const app = new App(page, folder);
    const { width, height } = start.size ?? { width: 390, height: 844 };
    await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.emulateTimezone("America/Toronto");
    // tsx wraps named functions in this helper, which a page doesn't have.
    await page.evaluateOnNewDocument("globalThis.__name = (target) => target;");
    // Chrome underlines words it doesn't know, at a random moment. The app doesn't.
    // A field with several lines grows with its text on a phone. Chrome needs to be told.
    await page.evaluateOnNewDocument(() => {
      const style = new CSSStyleSheet();
      style.replaceSync(
        "::spelling-error, ::grammar-error { text-decoration: none } textarea { field-sizing: content }",
      );
      document.adoptedStyleSheets = [style];
    });
    await page.evaluateOnNewDocument(readFileSync(path.join(__dirname, "clock.js"), "utf8"));
    await page.evaluateOnNewDocument(
      `globalThis.__preview = { signedIn: ${start.signedIn !== false}, notifications: "${start.notifications ?? "refused"}", clock: __startClock(${NOW}) };`,
    );
    page.on("pageerror", (error) => app.problems.add(`error: ${String(error).slice(0, 300)}`));
    await page.setRequestInterception(true);
    const data = { ...world(), ...start.world };
    page.on("request", (request) => void app.answer(request, build, data, start.api));
    await page.goto(ORIGIN + (start.path ?? "/"), { waitUntil: "load" });
    // The splash screen fades out first.
    await wait(SPLASH);
    return app;
  };

  /** Opens a screen by its route, such as "/events/event-1/invite". */
  open = (route: string) => this.page.evaluate((href) => globalThis.__router.push(href), route);

  /** Waits until these words are on the screen. */
  see = async (words: string) => {
    await this.until(words, () =>
      this.page.evaluate((text) => document.body.innerText.toLowerCase().includes(text.toLowerCase()), words),
    );
  };

  /** Taps what has this label or exactly these words. */
  tap = async (name: string) => {
    const { x, y } = await this.find(name);
    await this.ring(x, y);
    await this.pause(200);
    await this.page.mouse.click(x, y);
    await this.pause(200);
    await this.ring();
  };

  type = async (text: string) => {
    for (const letter of text) {
      await this.page.keyboard.type(letter);
      await this.pause(120);
    }
  };

  erase = async (letters: number) => {
    for (let i = 0; i < letters; i++) {
      await this.page.keyboard.press("Backspace");
      await this.pause(100);
    }
  };

  /** Scrolls the page under the middle of the screen down by this many points (up when negative). */
  scroll = async (distance: number) => {
    const { width, height } = this.page.viewport() ?? { width: 390, height: 844 };
    await this.page.mouse.move(width / 2, height / 2);
    const steps = Math.max(1, Math.round(Math.abs(distance) / 40));
    for (let i = 0; i < steps; i++) {
      await this.page.mouse.wheel({ deltaY: distance / steps });
      await this.pause(FRAME);
    }
  };

  /** Puts a finger on something, such as a sheet, moves it down by this many points (up when negative) and lets go. */
  drag = async (name: string, distance: number, ms = 400) => {
    const { x, y } = await this.find(name);
    const finger = await this.page.touchscreen.touchStart(x, y);
    const steps = Math.max(2, Math.round(ms / FRAME));
    for (let i = 1; i <= steps; i++) {
      await finger.move(x, y + (distance * i) / steps);
      await this.ring(x, y + (distance * i) / steps);
      await this.pause(FRAME);
    }
    await finger.end();
    await this.ring();
  };

  /** Lets time pass. In a recording this is what takes the pictures. */
  pause = async (ms: number) => {
    if (!this.onFrame) return void (await wait(ms));
    for (let passed = 0; passed < ms; passed += FRAME) {
      await this.settle();
      for (const answer of this.held.filter(({ at }) => at <= this.elapsed)) {
        this.held.splice(this.held.indexOf(answer), 1);
        answer.send();
        await wait(50);
      }
      await this.settle();
      await this.onFrame();
      await this.page.evaluate((step) => globalThis.__preview.clock.move(step), FRAME);
      this.elapsed += FRAME;
    }
  };

  /** Saves the screen as <name>.png. */
  picture = async (name: string) => {
    await this.page.evaluate(() => document.fonts.ready.then(() => undefined));
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(path.join(this.folder, `${name}.png`), await this.page.screenshot());
  };

  /** From here on, time only passes in `pause`, one frame at a time. */
  record = async (onFrame: () => Promise<void>) => {
    await this.page.evaluate(() => document.fonts.ready.then(() => undefined));
    await this.page.evaluate(() => globalThis.__preview.clock.stop());
    this.onFrame = onFrame;
  };

  stop = () => this.page.browserContext().close();

  private settle = async () => {
    await this.page.evaluate(() => globalThis.__preview.clock.settle());
    await wait(5);
  };

  private until = async <T>(name: string, look: () => Promise<T>) => {
    for (let waited = 0; waited < 10_000; waited += FRAME) {
      const found = await look();
      if (found) return found;
      await this.pause(FRAME);
    }
    await this.picture("not-found");
    throw new Error(`"${name}" did not appear; see ${path.join(this.folder, "not-found.png")}`);
  };

  /** The middle of what has this label or exactly these words. */
  private find = (name: string) =>
    this.until(name, () =>
      this.page.evaluate((wanted) => {
        const names = (element: Element) =>
          [element.getAttribute("aria-label"), element.childElementCount === 0 ? element.textContent : null].map(
            (text) => text?.trim().toLowerCase(),
          );
        const matches = [...document.querySelectorAll("*")].filter(
          (element) => names(element).includes(wanted.toLowerCase()) && element.getBoundingClientRect().width > 0,
        );
        // The last one is on top: a sheet or a screen that opened over another.
        const box = matches.at(-1)?.getBoundingClientRect();
        return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
      }, name),
    );

  /** Shows in a recording where the finger is. The ring is not part of the app. */
  private ring = async (x?: number, y?: number) => {
    if (!this.onFrame) return;
    await this.page.evaluate(
      (left, top) => {
        const id = "preview-ring";
        const ring = document.getElementById(id) ?? document.body.appendChild(document.createElement("div"));
        ring.id = id;
        ring.style.cssText =
          left === undefined || top === undefined
            ? "display:none"
            : `position:fixed;left:${left - 20}px;top:${top - 20}px;width:40px;height:40px;border-radius:50%;` +
              "background:rgba(120,170,255,.25);border:2px solid #9cc2ff;box-sizing:border-box;z-index:2147483647;pointer-events:none";
      },
      x,
      y,
    );
  };

  private answer = async (request: HTTPRequest, build: string, data: World, api?: Api) => {
    const url = new URL(request.url());
    if (["data:", "blob:"].includes(url.protocol)) return void request.continue();
    if (url.origin !== ORIGIN) {
      this.problems.add(`blocked: ${url.origin}${url.pathname}`);
      return void request.abort();
    }
    const respond = (body: string | Buffer, contentType: string, status = 200) =>
      // The page may be gone by now.
      void request.respond({ status, contentType, body }).catch(() => undefined);

    if (url.pathname.startsWith("/api/v2/")) {
      const details = {
        method: request.method(),
        path: url.pathname.slice("/api/v2".length),
        query: url.searchParams,
        body: JSON.parse(request.postData() || "null") as unknown,
        world: data,
      };
      let answer: Answer | undefined = api?.(details) ?? defaultApi(details);
      if (!answer) {
        this.problems.add(`no answer: ${details.method} ${details.path}`);
        answer = { code: "NOT_FOUND", status: 404 };
      }
      const final = answer;
      const send = () => {
        if (final === "offline") return void request.abort("internetdisconnected").catch(() => undefined);
        const meta = { timestamp: new Date(NOW).toISOString(), path: details.path };
        const body =
          "code" in final
            ? ({ message: "Refused by the preview", code: final.code, meta } satisfies ApiErrorDto)
            : { data: final.data, meta };
        respond(JSON.stringify(body), "application/json", final.status);
      };
      if (this.onFrame) this.held.push({ at: this.elapsed + ANSWER, send });
      else send();
      return;
    }

    const photo = /^\/photos\/(\d+)\.svg$/.exec(url.pathname);
    if (photo) return respond(drawPhoto(Number(photo[1])), "image/svg+xml");

    const file = path.join(build, decodeURIComponent(url.pathname));
    const found = existsSync(file) && statSync(file).isFile() ? file : path.join(build, "index.html");
    respond(readFileSync(found), TYPES[path.extname(found)] ?? "application/octet-stream");
  };
}
