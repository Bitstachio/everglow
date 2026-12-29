/**
 * Prepares Maestro results for upload: keeps the files on a short list, then
 * removes secret values from those.
 *
 * Maestro writes every `-e NAME=value` it was given into `commands.json`, so a
 * results directory from the login smoke holds `E2E_PASSWORD` in plain text.
 * The repository is public and so are its workflow artifacts.
 *
 * Usage: pnpm exec tsx scripts/scrub-maestro-results.ts <dir> <ENV_NAME> [<ENV_NAME>...]
 *
 * `UPLOADED` lists the files that are kept. Everything else is deleted first, so a
 * file that a later Maestro version adds stays out until it is listed.
 *
 * A picture can't be redacted, so one that may show an invite or the second account
 * is deleted (`removePrivatePictures`). The code in an invite link is replaced in
 * text files like a secret: it isn't known before the run, but its shape is.
 *
 * Text files have each secret, whole or typed in parts, replaced with `***`. A
 * binary file that contains a secret is deleted, because rewriting bytes inside
 * it would corrupt it. The directory is scanned again afterwards, and the script
 * exits 1 if any part of a secret is still present, so the workflow can refuse
 * to upload.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REDACTED = "***";

/** Forms a secret can take inside Maestro output: raw, JSON-escaped and URL-encoded. */
export const secretForms = (secret: string): string[] => {
  const forms = new Set([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)]);
  return [...forms].filter((form) => form.length > 0);
};

const MIN_SECRET_LENGTH = 8;
const MIN_PART_LENGTH = 6;
const EMAIL = /^[^@\s]+@[^@\s]+$/;

/**
 * A secret and its endings, longest first, for a value that is typed in parts.
 *
 * The ending after the first character is always there. The others are at least
 * half of the secret and 6 characters: a shorter one also matches ordinary text.
 * An email's endings stop before the `@`, because its domain alone is ordinary
 * text too. A secret under 8 characters can't be told from ordinary text at all,
 * so it throws and nothing is uploaded.
 */
export const secretParts = (secret: string): string[] => {
  const chars = [...secret];
  if (chars.length < MIN_SECRET_LENGTH) throw new Error(`A secret needs at least ${MIN_SECRET_LENGTH} characters.`);
  const lastStart = EMAIL.test(secret)
    ? Math.max(1, chars.indexOf("@") - 1)
    : chars.length - Math.max(MIN_PART_LENGTH, Math.ceil(chars.length / 2));
  const parts = [secret];
  for (let start = 1; start <= lastStart; start++) parts.push(chars.slice(start).join(""));
  return parts;
};

const listFiles = (dir: string): string[] => {
  if (!fs.existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
};

/** What CI uploads, as paths inside the results. A retried run has the same files under `attempt-1/`. */
const UPLOADED = [
  /(^|\/)report\.xml$/,
  /^attempts\.json$/,
  /^attempt-\d+\.log$/,
  /^attempt-\d+-device-lost\.log$/,
  /(^|\/)commands\.json$/,
  /(^|\/)maestro\.log$/,
  /(^|\/)screenshots\/[^/]+\.png$/,
  /(^|\/)takeScreenshot\/[^/]+\.png$/,
];

/** Deletes every file under `dir` that is not on the `UPLOADED` list, and returns how many. */
export const removeUnlistedFiles = (dir: string): number => {
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const name of fs.readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) continue;
    const listed = stat.isFile() && UPLOADED.some((pattern) => pattern.test(name.split(path.sep).join("/")));
    if (listed) continue;
    fs.rmSync(full, { force: true });
    removed += 1;
  }
  return removed;
};

/** An invite's code in its link: `/join?code=<code>`, also URL-encoded, or `/join/<code>`. */
const INVITE_CODE =
  /((?:join|invite)(?:\/|%2F)?(?:\?|%3F)?(?:code)?(?:=|%3D|\/|%2F)?)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** Whether a text holds an invite's link. */
export const hasInviteLink = (text: string): boolean => text.search(INVITE_CODE) >= 0;

/** The flow in which a second account signs in and joins an event with its invite. */
export const TWO_PEOPLE_FLOW = "Two people: invite, join, share";

/** Pages of the app that never show an email, a password, or an invite's link or QR code. */
const SAFE_PAGES = new Set(["event-stats", "event-people", "report-ticket", "photo-viewer-close", "home-new-event"]);

type ScreenNode = { attributes?: Record<string, string>; children?: ScreenNode[] };

const idsIn = (node: ScreenNode): string[] => [
  node.attributes?.["resource-id"] ?? "",
  ...(node.children ?? []).flatMap(idsIn),
];

/** By letters and digits only: a flow's folder has its name, but not always each other character. */
export const sameFlow = (folder: string, flow: string): boolean =>
  folder.replace(/[^a-z0-9]/gi, "") === flow.replace(/[^a-z0-9]/gi, "");

/** Whether the picture of a failed step may be kept, by the screen's texts and ids that Maestro saved with it. */
const mayKeepPicture = (picture: string, flow: string): boolean => {
  const saved = path.join(path.dirname(picture), "../screen-hierarchy", `${path.parse(picture).name}.json`);
  const text = fs.existsSync(saved) ? fs.readFileSync(saved, "utf8") : "";
  let ids: string[];
  try {
    ids = idsIn(JSON.parse(text) as ScreenNode);
  } catch {
    ids = [];
  }
  if (hasInviteLink(text) || ids.includes("invite-close")) return false;
  // Clipboard: Android shows what was just copied over any page.
  return !sameFlow(flow, TWO_PEOPLE_FLOW) || (ids.some((id) => SAFE_PAGES.has(id)) && !/clipboard/i.test(ids.join()));
};

/**
 * Deletes the pictures of failed steps that may show what can't be redacted: an invite
 * in any flow, and in the flow with two people everything but a few pages of the app.
 * Run it before `removeUnlistedFiles`, which deletes the saved texts it reads.
 */
export const removePrivatePictures = (dir: string): number => {
  const pictures = listFiles(dir).filter((file) => /\/screenshots\/[^/]+\.png$/.test(file.split(path.sep).join("/")));
  const hidden = pictures.filter((file) => !mayKeepPicture(file, path.basename(path.resolve(file, "../.."))));
  for (const file of hidden) fs.rmSync(file, { force: true });
  return hidden.length;
};

/** Renames folders with a colon, from a flow's name: GitHub refuses to upload a path with one. */
export const removeColons = (dir: string): void => {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const renamed = path.join(dir, entry.name.replaceAll(":", ""));
    if (entry.name.includes(":")) fs.renameSync(path.join(dir, entry.name), renamed);
    removeColons(renamed);
  }
};

const isText = (buffer: Buffer): boolean => !buffer.includes(0);

const containsAny = (buffer: Buffer, forms: string[]): boolean => forms.some((form) => buffer.includes(form));

export type ScrubResult = {
  redacted: string[];
  deleted: string[];
  remaining: string[];
};

/** Scrubs every file under `dir`, and the code of any invite link. Empty secret values are ignored. */
export const scrubDirectory = (dir: string, secrets: string[]): ScrubResult => {
  const forms = secrets.filter(Boolean).flatMap(secretParts).flatMap(secretForms);
  // Longest first, so a form that contains another is replaced whole.
  forms.sort((a, b) => b.length - a.length);
  const holdsSecret = (buffer: Buffer) => containsAny(buffer, forms) || hasInviteLink(buffer.toString("latin1"));
  const redacted: string[] = [];
  const deleted: string[] = [];

  for (const file of listFiles(dir)) {
    const buffer = fs.readFileSync(file);
    if (!holdsSecret(buffer)) continue;
    if (isText(buffer)) {
      let text = buffer.toString("utf8").replace(INVITE_CODE, `$1${REDACTED}`);
      for (const form of forms) text = text.split(form).join(REDACTED);
      fs.writeFileSync(file, text);
      redacted.push(file);
    } else {
      fs.rmSync(file, { force: true });
      deleted.push(file);
    }
  }

  const remaining = listFiles(dir).filter((file) => holdsSecret(fs.readFileSync(file)));
  return { redacted, deleted, remaining };
};

const main = (): void => {
  const [dir, ...envNames] = process.argv.slice(2);
  if (!dir || envNames.length === 0) {
    console.error("Usage: pnpm exec tsx scripts/scrub-maestro-results.ts <dir> <ENV_NAME> [<ENV_NAME>...]");
    process.exitCode = 1;
    return;
  }
  const secrets = envNames.map((name) => process.env[name] ?? "");
  const missing = envNames.filter((name, index) => secrets[index] === "");
  if (missing.length > 0) {
    console.log(`Not set, nothing to scrub for: ${missing.join(", ")}`);
  }
  console.log(`Removed ${removePrivatePictures(dir)} picture(s) that may show an invite or the second account.`);
  console.log(`Removed ${removeUnlistedFiles(dir)} file(s) that are not on the upload list.`);
  removeColons(dir);
  const { redacted, deleted, remaining } = scrubDirectory(dir, secrets);
  const relative = (file: string) => path.relative(dir, file);
  for (const file of redacted) console.log(`Redacted secrets in ${relative(file)}`);
  for (const file of deleted) console.log(`Deleted binary file holding a secret: ${relative(file)}`);
  if (remaining.length > 0) {
    for (const file of remaining) console.error(`Secret still present in ${relative(file)}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Scrubbed ${redacted.length + deleted.length} file(s) under ${dir}.`);
};

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) main();
