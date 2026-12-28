import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { buildEvent, buildParticipant, buildPhoto } from "../../features/events/testing/fixtures";
import type { CreateEventDto, CreateUserDetailsDto } from "../../lib/api/generated/types.gen";
import { type Answer, type Api, defaultApi } from "./api";
import { BUILD, MOBILE, PREVIEW } from "./build";
import { drawPhoto, newPerson, person, world } from "./data";
import { TYPES } from "./app";

// Runs the phone tests' own Maestro flows on the browser build, in a hidden Chrome. See docs/mac-smoke.md.

const YEAR = 365 * 86_400_000;
const LOGIN = "login-smoke";

/** A plain login page and photo picker, with the words the flows look for on an iPhone. */
const pageScript = (signedIn: boolean, onePageLogin: boolean) => {
  const page = globalThis as unknown as { __preview: Record<string, unknown> };
  // A form, so that Enter does what its button does.
  const show = (html: string) =>
    new Promise<void>((resolve) => {
      const cover = document.body.appendChild(document.createElement("form"));
      cover.style.cssText =
        "position:fixed;inset:0;z-index:9999;background:#fff;padding:80px 20px;display:grid;gap:20px";
      cover.innerHTML = html;
      cover.addEventListener("submit", (event) => {
        event.preventDefault();
        cover.remove();
        resolve();
      });
    });
  const session = (value: boolean) => fetch("/smoke/session", { method: "PUT", body: String(value) });
  page.__preview = {
    signedIn,
    logIn: async () => {
      const email = '<input placeholder="Email address">';
      const password = '<input placeholder="Password">';
      const next = "<button>Continue</button>";
      for (const fields of onePageLogin ? [email + password] : [email, password]) await show(fields + next);
      page.__preview.signedIn = true;
      await session(true);
    },
    logOut: async () => {
      page.__preview.signedIn = false;
      await session(false);
    },
    pickPhoto: async () => {
      await show("<div>Photo, January 01, 2001, 12:00 PM</div><button>Done</button>");
      const uri = "file:///picked/smoke-photo.jpg";
      sessionStorage.setItem(`file:${uri}`, "a photo");
      const asset = {
        uri,
        mimeType: "image/jpeg",
        fileName: "smoke-photo.jpg",
        type: "image",
        width: 900,
        height: 900,
      };
      return { canceled: false, assets: [asset] };
    },
  };
  // Maestro reads a label before a test id in a browser, but an id before both.
  const named = new WeakSet<Element>();
  const name = () =>
    document.querySelectorAll("[data-testid], [id]").forEach((element) => {
      if (element.id && !named.has(element)) return;
      named.add(element);
      // React can give the same element another test id, or none.
      const id = element.getAttribute("data-testid") ?? "";
      if (element.id !== id) element.id = id;
    });
  const options = { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid"] };
  new MutationObserver(name).observe(document, options);
  // Maestro scrolls the page in a browser, but only a list inside it moves.
  window.scroll = ((to: ScrollToOptions) => {
    let list = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (list && !/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
    list?.scrollBy({ top: (to.top ?? 0) - scrollY });
  }) as typeof window.scroll;
};

/** The made-up API, with what the flows write: it remembers the profile, the events and the photos. */
const smokeApi = (signedIn: boolean) => {
  const me = signedIn ? person() : newPerson();
  const data = { ...world(), me, events: [], people: [buildParticipant()], photos: [] } as ReturnType<typeof world>;
  data.limits.usage.activeEvents = 0;
  data.limits.newEvent.latestDate = new Date(Date.now() + YEAR).toISOString().slice(0, 10);
  let made = 0;

  const writes: Api = ({ method, path: route, query, body }) => {
    const [kind, id, action, last] = route.split("/").filter(Boolean);
    const event = kind === "events" ? data.events.find((item) => item.id === id) : undefined;
    switch (`${method} ${kind}/${event ? ":id" : id}${action ? `/${action}` : ""}${last ? `/${last}` : ""}`) {
      case "GET users/username-availability":
        return { data: { username: query.get("username"), available: true, suggestions: [] } };
      case "POST users/me/onboarding": {
        const { name, username } = body as CreateUserDetailsDto;
        data.me = person();
        Object.assign(data.me.details ?? {}, { name, username });
        return { data: data.me, status: 201 };
      }
      case "POST events/undefined": {
        const { title, date, timezone, description = null } = body as CreateEventDto;
        const now = new Date().toISOString();
        const closes = new Date(Date.now() + YEAR / 12).toISOString();
        made += 1;
        const created = buildEvent({ id: `event-${made}`, title, date, timezone, description, createdAt: now });
        Object.assign(created, { galleryOpensAt: now, galleryClosesAt: closes });
        data.events.push(created);
        return { data: created, status: 201 };
      }
      case "POST events/:id/photos/upload-urls": {
        const { files } = body as { files: unknown[] };
        const expiresAt = new Date(Date.now() + YEAR).toISOString();
        return {
          data: files.map(() => ({ photoId: `photo-${(made += 1)}`, uploadUrl: "/smoke/storage", expiresAt })),
          status: 201,
        };
      }
      case "POST events/:id/photos/confirm": {
        const { photoIds } = body as { photoIds: string[] };
        for (const photoId of photoIds) {
          const url = "/photos/2.svg";
          const createdAt = new Date().toISOString();
          const picture = { url, thumbnailUrl: url, displayUrl: url, createdAt };
          data.photos.unshift(buildPhoto({ id: photoId, eventId: id, ...picture }));
          if (event) event.photoCount += 1;
        }
        return { data: photoIds.map((photoId) => ({ photoId, status: "READY" })) };
      }
      case "POST events/:id/deactivate": {
        const now = new Date().toISOString();
        return {
          data: Object.assign(event ?? {}, { galleryState: "CLOSED", galleryClosesAt: now, deactivatedAt: now }),
        };
      }
      case "DELETE events/:id":
        data.events = data.events.filter((item) => item.id !== id);
        data.photos = data.photos.filter((photo) => photo.eventId !== id);
        return { data: null };
    }
    return undefined;
  };
  return {
    answerTo: (request: Omit<Parameters<Api>[0], "world">): Answer | undefined =>
      writes({ ...request, world: data }) ?? defaultApi({ ...request, world: data }),
    /** The events a flow made and never deleted. */
    left: () => data.events.map((event) => event.title),
  };
};

/** The build and its made-up API, at a free port. */
const serve = async (startsSignedIn: boolean, onePageLogin: boolean, missing: Set<string>) => {
  const { answerTo, left } = smokeApi(startsSignedIn);
  let signedIn = startsSignedIn;
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    const send = (body: string | Buffer, type: string, status = 200) =>
      response.writeHead(status, { "Content-Type": type }).end(body);

    if (pathname === "/smoke/session") {
      signedIn = text === "true";
      return send("", "text/plain");
    }
    if (pathname === "/smoke/storage") return send("", "text/plain");
    if (pathname.startsWith("/api/v2/")) {
      const details = { method: request.method ?? "GET", path: pathname.slice("/api/v2".length), query: searchParams };
      const answer = answerTo({ ...details, body: JSON.parse(text || "null") as unknown });
      const meta = { timestamp: new Date().toISOString(), path: details.path };
      if (answer && answer !== "offline" && "data" in answer) {
        return send(JSON.stringify({ data: answer.data, meta }), TYPES[".json"], answer.status);
      }
      missing.add(`no answer: ${details.method} ${details.path}`);
      return send(JSON.stringify({ message: "Not in the smoke", code: "NOT_FOUND", meta }), TYPES[".json"], 404);
    }
    const photo = /^\/photos\/(\d+)\.svg$/.exec(pathname);
    if (photo) return send(drawPhoto(Number(photo[1])), TYPES[".svg"]);

    const file = path.join(BUILD, decodeURIComponent(pathname));
    if (existsSync(file) && statSync(file).isFile()) {
      return send(readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
    }
    // tsx wraps named functions in __name, which a page doesn't have.
    const script = `<script>globalThis.__name = (target) => target; (${pageScript.toString()})(${signedIn}, ${onePageLogin})</script>`;
    return send(
      readFileSync(path.join(BUILD, "index.html"), "utf8").replace("<head>", `<head>${script}`),
      TYPES[".html"],
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, left, stop: () => server.close() };
};

/**
 * The flows as they are, but opened at an address: Maestro wants `url` in a browser and `appId` on a phone.
 * An id next to a text goes too: a phone has both on one element, a browser on two, so nothing would match.
 */
const copyFlows = (to: string, origin: string) => {
  cpSync(path.join(MOBILE, ".maestro"), to, { recursive: true, filter: (file) => path.basename(file) !== "results" });
  for (const file of readdirSync(to, { recursive: true, encoding: "utf8" })) {
    if (!/^(flows|helpers)\/.*\.yaml$/.test(file)) continue;
    const target = path.join(to, file);
    const flow = readFileSync(target, "utf8").replace(/^appId: .*$/m, `url: ${origin}`);
    writeFileSync(target, flow.replace(/^( +)id: .*\n(?=\1text: )/gm, ""));
  }
};

/** One flow in its own Chrome. Every flow but the login one starts signed in, as it does on the phone. */
const runFlow = async (name: string, out: string, onePageLogin: boolean) => {
  const missing = new Set<string>();
  const { origin, left, stop } = await serve(name !== LOGIN, onePageLogin, missing);
  copyFlows(path.join(out, ".maestro"), origin);
  const args = ["test", "--headless", "--screen-size", "390x844", "--test-output-dir", out, "--debug-output", out];
  const account = ["-e", "E2E_EMAIL=ada@example.com", "-e", "E2E_PASSWORD=preview"];
  let printed = "";
  const finished = await new Promise<boolean>((resolve, reject) => {
    const maestro = spawn("maestro", [...args, ...account, path.join(out, ".maestro/flows", `${name}.yaml`)]);
    maestro.stdout.on("data", (text) => (printed += text));
    maestro.stderr.on("data", (text) => (printed += text));
    maestro.once("error", () => reject(new Error("Maestro was not found. docs/e2e.md says how to install it.")));
    maestro.once("close", (code) => resolve(code === 0));
  });
  stop();
  // Maestro can pass without deleting: "no such event" is also true when it looks in the wrong place.
  const notDeleted = left();
  const passed = finished && notDeleted.length === 0;
  console.log(`${passed ? "passed" : "FAILED"}  ${path.basename(out)}`);
  missing.forEach((line) => console.log(`        ${line}`));
  notDeleted.forEach((title) => console.log(`        not deleted: ${title}`));
  if (!passed) console.log(printed);
  return passed;
};

/** Opens an `everglowmobile://` link, which only a phone can. */
const PHONE_ONLY = "join-paste-invalid";

/**
 * All flows that a browser can run at once, or one by its file name. The login runs twice: with the email and the
 * password on two pages, as on staging, and with both on one.
 */
export const smoke = async (only?: string) => {
  const out = path.join(PREVIEW, "out/smoke");
  rmSync(out, { recursive: true, force: true });
  const all = readdirSync(path.join(MOBILE, ".maestro/flows"))
    .map((file) => path.parse(file).name)
    .filter((name) => name !== PHONE_ONLY);
  const flows = all.filter((name) => !only || name === only);
  if (flows.length === 0) throw new Error(`No flow is named ${only}. There are: ${all.join(", ")}`);
  const runs = flows.map((name) => ({ name, folder: name, onePageLogin: false }));
  if (flows.includes(LOGIN)) runs.push({ name: LOGIN, folder: `${LOGIN}-one-page`, onePageLogin: true });
  const results = await Promise.all(
    runs.map(({ name, folder, onePageLogin }) => {
      mkdirSync(path.join(out, folder), { recursive: true });
      return runFlow(name, path.join(out, folder), onePageLogin);
    }),
  );
  if (results.includes(false)) throw new Error(`Maestro's pictures and logs are in ${out}`);
};
