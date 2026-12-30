import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { buildEvent, buildInvitePreview, buildParticipant, buildPhoto } from "../../features/events/testing/fixtures";
import type {
  CreateEventDto,
  CreateUserDetailsDto,
  EventBanResponseDto,
  JoinEventDto,
} from "../../lib/api/generated/types.gen";
import { type Answer, type Api, defaultApi } from "./api";
import { BUILD, build, MOBILE, PREVIEW } from "./build";
import { drawPhoto, newPerson, person, world } from "./data";
import { TYPES } from "./app";
import { lostChrome } from "./lost-chrome";
import { removeColons } from "../scrub-maestro-results";

// Runs the smoke tests' own Maestro flows on the browser build, in a hidden Chrome. See docs/smoke-tests.md.

const YEAR = 365 * 86_400_000;
const LOGIN = "login-smoke";
const LONGEST = "two-people";
const ADA = "ada@example.com";
const GUEST = "ben@example.com";
/** Not a flow for the phones: what the two-people flow does after a step failed halfway Ben's sign-in. */
const CLEAN_UP = "clean-up";

/** A plain login page and photo picker, with the words the flows look for on an iPhone. */
const pageScript = (signedInAs: string, onePageLogin: boolean) => {
  const page = globalThis as unknown as { __preview: Record<string, unknown> };
  // A form, so that Enter does what its button does.
  const show = (html: string) =>
    new Promise<string[]>((resolve) => {
      const cover = document.body.appendChild(document.createElement("form"));
      cover.style.cssText =
        "position:fixed;inset:0;z-index:9999;background:#fff;padding:80px 20px;display:grid;gap:20px";
      cover.innerHTML = html;
      cover.addEventListener("submit", (event) => {
        event.preventDefault();
        const typed = [...cover.querySelectorAll("input")].map((input) => input.value);
        cover.remove();
        resolve(typed);
      });
    });
  const session = (email: string) => {
    page.__preview.signedIn = email !== "";
    page.__preview.email = email || undefined;
    return fetch("/smoke/session", { method: "PUT", body: email });
  };
  // Kept outside the page, which opens again with every launch.
  const clipboard = {
    readText: () => fetch("/smoke/clipboard").then((answer) => answer.text()),
    writeText: (text: string) => fetch("/smoke/clipboard", { method: "PUT", body: text }),
  };
  Object.defineProperty(navigator, "clipboard", { value: clipboard });
  // The phone's share window, with the one choice the flows use.
  const share = async ({ text = "" }: ShareData) => {
    await show("<button>Copy</button>");
    await clipboard.writeText(text);
  };
  Object.defineProperty(navigator, "share", { value: share });
  page.__preview = {
    signedIn: signedInAs !== "",
    email: signedInAs || undefined,
    logIn: async () => {
      // As Auth0's page, it knows who signed in here before and only asks for a yes.
      const known = await fetch("/smoke/browser").then((answer) => answer.text());
      if (known) {
        await show("<button>Accept</button>");
        return session(known);
      }
      const email = '<input placeholder="Email address">';
      const password = '<input placeholder="Password">';
      const next = "<button>Continue</button>";
      let typed = "";
      for (const fields of onePageLogin ? [email + password] : [email, password]) {
        const [first] = await show(fields + next);
        typed ||= first;
      }
      await session(typed);
    },
    logOut: () => session(""),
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
  // Maestro looks for text, not for a label, so each button's label is also there as text nobody sees.
  const label = () =>
    document.querySelectorAll("[tabindex][aria-label]").forEach((button) => {
      const label = button.getAttribute("aria-label") ?? "";
      const text =
        button.querySelector(":scope > span[data-label]") ?? button.appendChild(document.createElement("span"));
      if (text.getAttribute("data-label") === label) return;
      text.setAttribute("data-label", label);
      text.setAttribute("aria-hidden", "true");
      text.setAttribute("style", "position:absolute;inset:0;overflow:hidden;opacity:0;pointer-events:none");
      text.textContent = label;
    });
  const options = { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid", "aria-label"] };
  new MutationObserver(() => (name(), label())).observe(document, options);
  // Maestro scrolls the page in a browser, but only a list inside it moves.
  window.scroll = ((to: ScrollToOptions) => {
    let list = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (list && !/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
    list?.scrollBy({ top: (to.top ?? 0) - scrollY });
  }) as typeof window.scroll;
};

/** The made-up API, with what the flows write: it remembers the profiles, the events, who is in them and the photos. */
const smokeApi = (hasProfile: boolean) => {
  const accounts = new Map([
    [ADA, hasProfile ? person() : newPerson()],
    [GUEST, { ...newPerson(), id: "user-2" }],
  ]);
  const data = { ...world(), events: [], people: [], photos: [] } as ReturnType<typeof world>;
  data.limits.usage.activeEvents = 0;
  data.limits.newEvent.latestDate = new Date(Date.now() + YEAR).toISOString().slice(0, 10);
  let made = 0;

  const asMember = ({ id, details }: ReturnType<typeof person>, accessLevel: "ORGANIZER" | "PARTICIPANT") =>
    buildParticipant({ userId: id, name: details?.name, username: details?.username, accessLevel });
  const invite = (code: number) =>
    `https://everglow.social/join?code=00000000-0000-4000-8000-${String(code).padStart(12, "0")}`;

  const writes: Api = ({ method, path: route, query, body, world: { me } }) => {
    const [kind, id, action, last] = route.split("/").filter(Boolean);
    const event = kind === "events" ? data.events.find((item) => item.id === id) : undefined;
    if (method === "GET" && action === "preview") return undefined;
    switch (`${method} ${kind}/${event ? ":id" : id}${action ? `/${action}` : ""}${last ? `/${last}` : ""}`) {
      case "GET users/username-availability":
        return { data: { username: query.get("username"), available: true, suggestions: [] } };
      case "POST users/me/onboarding": {
        const { name, username } = body as CreateUserDetailsDto;
        const onboarded = person({ id: me.id });
        Object.assign(onboarded.details ?? {}, { name, username });
        Object.assign(me, onboarded);
        return { data: me, status: 201 };
      }
      case "POST events/undefined": {
        const { title, date, timezone, description = null } = body as CreateEventDto;
        const now = new Date().toISOString();
        const closes = new Date(Date.now() + YEAR / 12).toISOString();
        made += 1;
        const created = buildEvent({ id: `event-${made}`, title, date, timezone, description, createdAt: now });
        const invites = (["PARTICIPANT", "VIEWER"] as const).map((accessLevel, index) => ({
          accessLevel,
          invitationUrl: invite(made * 10 + index),
        }));
        Object.assign(created, { galleryOpensAt: now, galleryClosesAt: closes, creatorId: me.id, invites });
        data.events.push(created);
        data.people = [asMember(me, "ORGANIZER")];
        return { data: created, status: 201 };
      }
      case "POST events/join": {
        const { invitationUrl } = body as JoinEventDto;
        const joined = data.events.find(({ invites }) =>
          invitationUrl.includes(invites[0].invitationUrl.split("=")[1]),
        );
        if (!joined) return { code: "NOT_FOUND", status: 404 };
        data.people.push(asMember(me, "PARTICIPANT"));
        joined.usage.members += 1;
        return { data: seenBy(me.id, joined), status: 201 };
      }
      case "GET events/:id/bans":
        return { data: { items: removed } };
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
          data.photos.unshift(buildPhoto({ id: photoId, eventId: id, addedById: me.id, ...picture }));
          if (event) event.photoCount += 1;
        }
        return { data: photoIds.map((photoId) => ({ photoId, status: "READY" })) };
      }
      case "POST events/:id/deactivate": {
        const now = new Date().toISOString();
        // As the API: with photos to save the gallery stays for a last day.
        const closes = event?.photoCount
          ? { galleryClosesAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() }
          : { galleryState: "CLOSED" as const, galleryClosesAt: now };
        return { data: Object.assign(event ?? {}, { ...closes, deactivatedAt: now }) };
      }
      case "DELETE events/:id":
        data.events = data.events.filter((item) => item.id !== id);
        data.photos = data.photos.filter((photo) => photo.eventId !== id);
        return { data: null };
    }
    if (method === "DELETE" && kind === "photos") {
      const of = data.photos.find((photo) => photo.id === id)?.eventId;
      const its = data.events.find((item) => item.id === of);
      if (its) its.photoCount -= 1;
      data.photos = data.photos.filter((photo) => photo.id !== id);
      return { data: null };
    }
    if (method === "DELETE" && event && action === "participants") {
      const person = data.people.find(({ userId }) => userId === last);
      if (person) removed.push({ userId: person.userId, name: person.name, username: person.username });
      data.people = data.people.filter(({ userId }) => userId !== last);
      event.usage.members -= 1;
      return { data: null };
    }
    return undefined;
  };
  const removed: EventBanResponseDto[] = [];
  type MadeUpEvent = (typeof data.events)[number];
  /** An event as one member gets it: only an organizer has its invites. */
  const seenBy = (userId: string, event: MadeUpEvent): MadeUpEvent => {
    const accessLevel = data.people.find((member) => member.userId === userId)?.accessLevel ?? "PARTICIPANT";
    return accessLevel === "ORGANIZER" ? event : { ...event, accessLevel, invites: [], invitationUrl: null };
  };
  return {
    answerTo: (email: string, request: Omit<Parameters<Api>[0], "world">): Answer | undefined => {
      const me = accounts.get(email) ?? newPerson();
      const isIn = data.people.some(({ userId }) => userId === me.id);
      const [event] = data.events;
      const preview = event && {
        title: event.title,
        date: event.date,
        timezone: event.timezone,
        invitationUrl: event.invites[0].invitationUrl,
        galleryState: event.galleryState,
        galleryOpensAt: event.galleryOpensAt,
        galleryClosesAt: event.galleryClosesAt,
        host: { userId: event.creatorId, name: person().details?.name ?? null },
      };
      const seen = {
        ...data,
        me,
        events: isIn ? data.events.map((item) => seenBy(me.id, item)) : [],
        invite: buildInvitePreview(preview),
      };
      return writes({ ...request, world: seen }) ?? defaultApi({ ...request, world: seen });
    },
    /** The events a flow made and never deleted. */
    left: () => data.events.map((event) => event.title),
  };
};

/** The build and its made-up API, at a free port. */
const serve = async (name: string, onePageLogin: boolean, missing: Set<string>) => {
  let signedInAs = name === LOGIN || name === CLEAN_UP ? "" : ADA;
  // Who the browser of the login page remembers, until somebody signs out.
  let inBrowser = name === CLEAN_UP ? GUEST : signedInAs;
  const { answerTo, left } = smokeApi(name !== LOGIN);
  let clipboard = "";
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    const send = (body: string | Buffer, type: string, status = 200) =>
      response.writeHead(status, { "Content-Type": type }).end(body);

    if (pathname === "/smoke/session") {
      signedInAs = text;
      inBrowser = text;
      return send("", "text/plain");
    }
    if (pathname === "/smoke/browser") return send(inBrowser, "text/plain");
    if (pathname === "/smoke/clipboard") {
      if (request.method === "PUT") clipboard = text;
      return send(clipboard, "text/plain");
    }
    if (pathname === "/smoke/storage") return send("", "text/plain");
    if (pathname.startsWith("/api/v2/")) {
      const details = { method: request.method ?? "GET", path: pathname.slice("/api/v2".length), query: searchParams };
      const answer = answerTo(signedInAs, { ...details, body: JSON.parse(text || "null") as unknown });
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
    const script = `<script>globalThis.__name = (target) => target; (${pageScript.toString()})("${signedInAs}", ${onePageLogin})</script>`;
    return send(
      readFileSync(path.join(BUILD, "index.html"), "utf8").replace("<head>", `<head>${script}`),
      TYPES[".html"],
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, left, stop: () => server.close() };
};

/** Steps for a popup that only a phone shows. Maestro would wait 7 seconds for each before it goes on without it. */
const PHONE_POPUP =
  /^( *)- runFlow:\n\1 {4}when:\n\1 {6}visible: "(?:\.\*Wants to Use\.\*|Not [Nn]ow)"\n\1 {4}commands:\n\1 {6}- tapOn: .*\n/gm;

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
    writeFileSync(target, flow.replace(PHONE_POPUP, "").replace(/^( +)id: .*\n(?=\1text: )/gm, ""));
  }
  const cleanUp = `url: ${origin}
---
- runFlow: ../helpers/return-to-first-account.yaml
- launchApp: { clearState: false }
- extendedWaitUntil: { visible: { id: "events-profile-button" }, timeout: 30000 }
- tapOn: { id: "events-profile-button" }
- extendedWaitUntil: { visible: "Ada Lovelace", timeout: 30000 }
`;
  writeFileSync(path.join(to, `flows/${CLEAN_UP}.yaml`), cleanUp);
};

/** Whether Maestro's own bug ended the flow, and not the app. */
const endedByMaestro = (out: string) => {
  const logs = path.join(out, ".maestro/tests");
  if (!existsSync(logs)) return false;
  return readdirSync(logs, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "maestro.log")
    .some((file) => lostChrome(readFileSync(path.join(logs, file), "utf8")));
};

/** One flow in its own Chrome. Every flow but the login one starts signed in, as it does on the phone. */
const runFlow = async (name: string, out: string, onePageLogin: boolean, tries = 2): Promise<boolean> => {
  mkdirSync(out, { recursive: true });
  const missing = new Set<string>();
  const { origin, left, stop } = await serve(name, onePageLogin, missing);
  copyFlows(path.join(out, ".maestro"), origin);
  const args = ["test", "--headless", "--screen-size", "390x844", "--test-output-dir", out, "--debug-output", out];
  const values = [`E2E_EMAIL=${ADA}`, "E2E_PASSWORD=preview", `E2E_GUEST_EMAIL=${GUEST}`, "E2E_GUEST_PASSWORD=preview"];
  const account = values.flatMap((value) => ["-e", value]);
  let printed = "";
  const started = Date.now();
  const finished = await new Promise<boolean>((resolve, reject) => {
    // Java's quick compiler alone: less work for the processor, so Maestro loses Chrome less often.
    const env = { ...process.env, MAESTRO_OPTS: "-XX:TieredStopAtLevel=1" };
    const flow = path.join(out, ".maestro/flows", `${name}.yaml`);
    const maestro = spawn("maestro", [...args, ...account, flow], { env });
    maestro.stdout.on("data", (text) => (printed += text));
    maestro.stderr.on("data", (text) => (printed += text));
    maestro.once("error", reject);
    maestro.once("close", (code) => resolve(code === 0));
  });
  stop();
  // Maestro can pass without deleting: "no such event" is also true when it looks in the wrong place.
  const notDeleted = left();
  const passed = finished && notDeleted.length === 0;
  if (!finished && tries > 1 && endedByMaestro(out)) {
    console.log(`again   ${path.basename(out)}: Maestro lost its connection to Chrome (Maestro issue 3775)`);
    renameSync(out, `${out}-lost`);
    return runFlow(name, out, onePageLogin, tries - 1);
  }
  console.log(
    `${passed ? "passed" : "FAILED"}  ${path.basename(out)} (${Math.round((Date.now() - started) / 1000)} s)`,
  );
  missing.forEach((line) => console.log(`        ${line}`));
  notDeleted.forEach((title) => console.log(`        not deleted: ${title}`));
  // Keep only what belongs to a failure.
  if (passed) rmSync(out, { recursive: true, force: true });
  else console.log(printed);
  return passed;
};

/** Maestro loses Chrome far more often when more flows share the four processors of GitHub's machine. */
const AT_ONCE = 3;

/** Opens an `everglowmobile://` link, which only a phone can. */
const PHONE_ONLY = "join-paste-invalid";

/**
 * Builds the app, then runs all flows that a browser can, a few at a time, or one by its file name. The login runs
 * twice: with the email and the password on two pages, as on staging, and with both on one.
 */
export const smoke = async (only?: string) => {
  if (only === PHONE_ONLY) throw new Error(`${only} opens a link that only a phone can. Run it there: docs/e2e.md`);
  const all = readdirSync(path.join(MOBILE, ".maestro/flows"))
    .map((file) => path.parse(file).name)
    .filter((name) => name !== PHONE_ONLY)
    .concat(CLEAN_UP);
  const flows = all.filter((name) => !only || name === only);
  if (flows.length === 0) throw new Error(`No flow is named ${only}. There are: ${all.join(", ")}`);
  // Its first start on a machine unpacks files in one place, which fails when two flows do that at once.
  const { error } = spawnSync("maestro", ["--version"]);
  if (error) throw new Error("Maestro was not found. docs/e2e.md says how to install it.");
  build();
  const out = path.join(PREVIEW, "out/smoke");
  rmSync(out, { recursive: true, force: true });
  const runs = flows.map((name) => ({ name, folder: name, onePageLogin: false }));
  if (flows.includes(LOGIN)) runs.push({ name: LOGIN, folder: `${LOGIN}-one-page`, onePageLogin: true });
  // The longest first, so that the others run beside it.
  runs.sort((a, b) => Number(b.name === LONGEST) - Number(a.name === LONGEST));
  const results: boolean[] = [];
  const next = async (): Promise<void> => {
    const run = runs.shift();
    if (!run) return;
    results.push(await runFlow(run.name, path.join(out, run.folder), run.onePageLogin));
    return next();
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  removeColons(out);
  if (!results.includes(false)) return;
  throw new Error(`Maestro's pictures and logs are in ${out}`);
};
