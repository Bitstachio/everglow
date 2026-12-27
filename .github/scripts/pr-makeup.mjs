#!/usr/bin/env node
// Writes the comment that shows, as a pie, what a pull request's changed lines
// are: API, mobile and admin code, tests, generated files, docs and the rest, with a
// few warnings. It only informs; no check depends on it.
//
// Usage: node pr-makeup.mjs <files.json> > comment.md
//   files.json  the pages of `gh api repos/{repo}/pulls/{n}/files --paginate --slurp`

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MARKER = "<!-- everglow-pr-makeup -->";

// The first kind that matches wins. Each kind keeps its color in every pull
// request. One set has to work on GitHub's light and dark pages, for color
// blind readers too, so check a new color against all the others.
const KINDS = [
  {
    name: "Generated",
    color: "#8b949e",
    match:
      /(^|\/)(pnpm-lock\.yaml|skills-lock\.json|\.terraform\.lock\.hcl|migration_lock\.toml)$|^api\/openapi\/openapi\.json$|^(mobile|admin)\/lib\/api\/generated\//,
  },
  { name: "Docs", color: "#c98a04", match: /\.mdx?$|(^|\/)docs\/|^mobile\/\.agents\// },
  {
    name: "Tests",
    color: "#00a888",
    match:
      /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(test|testing|fixtures|__mocks__|\.maestro)\/|(^|\/)testing\.ts$|(^|\/)(jest|vitest)\.[\w.]+$/,
  },
  { name: "API code", color: "#3d95f0", match: /^api\// },
  { name: "Mobile code", color: "#6a4ce2", match: /^mobile\// },
  { name: "Admin code", color: "#a83280", match: /^admin\// },
  { name: "Other", color: "#d2451e", match: /./ },
];

const APP_CODE = ["API code", "Mobile code", "Admin code"];
const SCRIPT = /\.[cm]?[jt]sx?$/;
/** App code that adds fewer lines than this may go without a test. */
const UNTESTED_LINES = 20;

const DATABASE = /^(api|admin)\/prisma\/(migrations\/.+\.sql|schema\.prisma)$/;
const ACCESS =
  /^api\/src\/(auth|casl|sdk\/auth0)\/|^api\/src\/config\/auth0|(?<!rate-limit)\.(guard|strategy)\.ts$|^mobile\/(context\/auth-|lib\/auth)|^admin\/(lib\/auth\/|proxy\.ts$|app\/mcp\/route\.ts$|features\/work\/(access|work-access|agent-key|agent-connections)\.ts$)/;
const INFRASTRUCTURE = /^(infra|\.github|api\/copilot)\/|(^|\/)(Dockerfile|docker-compose\.yml|wrangler\.\w+)$/;

export const kindOf = (path) => KINDS.find((kind) => kind.match.test(path)).name;

const warningsFor = (files) => {
  // A test of a guard doesn't change who gets in.
  const code = files.filter((file) => !["Generated", "Docs", "Tests"].includes(file.kind));
  const tested = files.some((file) => file.kind === "Tests" && file.additions > 0);
  const addedCode = code
    .filter((file) => APP_CODE.includes(file.kind) && SCRIPT.test(file.path))
    .reduce((sum, file) => sum + file.additions, 0);
  return [
    code.some((file) => DATABASE.test(file.path)) && "Changes the database: check the schema and its migration",
    code.some((file) => ACCESS.test(file.path)) && "Changes sign-in or permissions: check who gets access",
    files.some((file) => INFRASTRUCTURE.test(file.path)) &&
      "Changes infrastructure or GitHub workflows: check what it runs and what it can access",
    addedCode >= UNTESTED_LINES && !tested && "Adds app code without tests",
  ].filter(Boolean);
};

const number = (value) => value.toLocaleString("en-US");
const share = (part, total) => {
  const percent = Math.round((part / total) * 100);
  return percent === 0 ? "under 1%" : `${percent}%`;
};

const pie = (slices) => {
  const colors = Object.fromEntries(slices.map((slice, index) => [`pie${index + 1}`, slice.color]));
  const theme = { ...colors, pieOpacity: "1", pieSectionTextColor: "#ffffff" };
  return [
    "```mermaid",
    `%%{init: ${JSON.stringify({ themeVariables: theme })}}%%`,
    "pie showData",
    ...slices.map((slice) => `    "${slice.name}" : ${slice.lines}`),
    "```",
  ];
};

/** The comment for a pull request's files, as GitHub's API lists them. */
export const describe = (apiFiles) => {
  const files = apiFiles.map(({ filename, additions, deletions }) => ({
    path: filename,
    kind: kindOf(filename),
    additions,
    lines: additions + deletions,
  }));
  const total = files.reduce((sum, file) => sum + file.lines, 0);
  // Largest first: Mermaid hands out the colors in the order it draws.
  const slices = KINDS.map(({ name, color }) => ({
    name,
    color,
    lines: files.filter((file) => file.kind === name).reduce((sum, file) => sum + file.lines, 0),
  }))
    .filter((slice) => slice.lines > 0)
    .sort((a, b) => b.lines - a.lines);
  const appCode = slices.filter((slice) => APP_CODE.includes(slice.name)).reduce((sum, slice) => sum + slice.lines, 0);

  const headline =
    total === 0
      ? "No lines changed, only files such as images"
      : appCode === 0
        ? `No app code changed (${number(total)} changed ${total === 1 ? "line" : "lines"})`
        : `${number(appCode)} of ${number(total)} changed lines are app code`;
  const warnings = warningsFor(files);
  return [
    MARKER,
    `### ${headline}`,
    ...(warnings.length > 0 ? ["", ...warnings.map((warning) => `- ⚠️ ${warning}`)] : []),
    ...(total > 0
      ? [
          "",
          ...pie(slices),
          "",
          "<details><summary>See the numbers</summary>",
          "",
          "| | Lines | Share |",
          "| --- | ---: | ---: |",
          ...slices.map((slice) => `| ${slice.name} | ${number(slice.lines)} | ${share(slice.lines, total)} |`),
          "",
          "</details>",
        ]
      : []),
    "",
  ].join("\n");
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(describe(JSON.parse(readFileSync(process.argv[2], "utf8")).flat()));
}
