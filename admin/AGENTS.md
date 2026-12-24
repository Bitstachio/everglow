# Conventions

The rules for this repo, for people and for coding agents. This is the only place they are written: change a rule here, in a pull request.

**This repo is public.** Everything pushed here, including branches, pull requests and screenshots, can be read by anyone.

## Git

- **Branches:** `<type>/<short-slug>`, such as `feat/sign-in` or `fix/report-sort`. Types are the Conventional Commits ones: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`, `build`, `ci`.
- **Commits:** a subject line only. Start with a lowercase letter, no trailing period, no `feat:` prefix. One logical step each, so a reviewer can follow the branch commit by commit.
- **No tool stamps** on commits, pull requests or issues: no `Co-authored-by` for a coding agent and no "Generated with". Remove one if a tool adds it.

## Pull requests

- **Title:** Conventional Commits, at most 50 characters, imperative, such as `feat(work): add the issue board`. It becomes the commit on `main`.
- **Scopes:** `auth`, `admin`, `work`, `mcp`, `ui`, `api-client`. Leave the scope out for repo-wide changes.
- **Body:** Summary, Why, Notes (only when there is something to say) and Test plan. Tick a box only for a check that ran and passed on the final version. Add a screenshot when a screen changes, with made-up data.
- **Size:** one clear story each. Split larger work into a stack with `gh stack`, where every layer passes CI by itself.
- **Merging:** squash only, and only when the repo's owner says so. `main` takes changes through pull requests with CI green.

## Code

- **Folders:** `app/` holds routes and stays thin. `features/<area>/` holds what an area needs (`reports`, `accounts`, `work`, `mcp`). `components/ui/` holds shared controls and `components/charts/` the charts. `lib/` holds code with no screen. Create a folder when its first file needs it.
- **Names:** kebab-case files. A test sits next to its file, as `name.test.ts`, or `name.db.test.ts` when it needs a real Postgres.
- **Style:** arrow functions, named exports except where Next.js needs a default one. Prettier and ESLint decide the rest.
- **Shared controls:** look in `components/ui/` before making one. A new look for the same job is a variant there, not a copy in a screen.
- **Colors and radii:** use the Geist names in `app/globals.css`, never a raw hex value. Charts have a few more in `components/charts/chart-colors.css`.
- **Words on screen:** plain and short. Headings in Title Case, buttons as Verb + Noun ("Suspend Event").
- **Comments** say why, not what.

## Screens

- **Loading:** a skeleton in the shape of the real content, for the page (`loading.tsx`) and for each slow part (`Suspense`). The header, tabs and filters show at once, and nothing moves when the data arrives. A button that is working says so and can't be pressed twice.
- **Lists that can grow have pages,** with `components/ui/pagination.tsx`. Never load everything, and never cut a list off without saying so. Show a total only when the server gives one.
- **Search, filters, sorting and the page are in the address,** so Back, a reload and a shared link work. Changing a filter goes back to the first page, and there is one clear way to remove it.
- **Design every state:** nothing yet, nothing that matches, not found, no access, and couldn't load, with Try Again. When one part fails, only that part says so.
- **Ask before anything changes for a user,** in an event, or about a photo or a report, always with `ConfirmDialog`. Never on the first click, from a menu, by a key alone or from a row. Name exactly who or what it is about, say what happens to whom, to how many people when we know, and whether it can be undone. The button repeats the verb ("Suspend Event"), never "OK" or "Yes".
- **What can't be undone also needs a word typed** (`finalWord`), such as the event's title. Don't ask for it for anything else, or people stop reading it.
- **The issue tracker's own changes** don't have to ask when they can be undone there. Deleting always asks.
- **After an action,** say that it worked and show the new state. A refusal says what to do next and keeps what was typed. It is never lost: a dialog can't be closed while it is sending, and when the page goes away under it, `LostAnswerProvider` says what became of it.
- **Queues and numbers say when they were loaded,** with a button to refresh them where waiting matters. Never refresh by itself, or fetch ahead, anything the API logs as someone looking.
- **A toast** (`useToast` in `components/ui/toast.tsx`) says in a few words that something worked, when what changed isn't in view or the page changes: "Account suspended." The page shows the new state as well, so nothing is lost with the toast. No toast for what the screen already makes obvious, and none for a refusal or an error: those stay in the dialog or beside the field.
- **Tables** keep their header in view, have numbers on the right in figures of one width, and scroll by themselves on a phone. Long text wraps, or can be opened in full.
- **Light and dark:** check every screen in both. A new color gets both values, as `light-dark(<light>, <dark>)`, from Geist. No `dark:` classes. Text has a contrast of 4.5:1, and what makes a control visible 3:1. Reported photos are never filtered or dimmed.
- **Everyone can use it:** with only a keyboard and a visible focus, with a screen reader, at 390 px, and with reduced motion.
- **Only what helps someone decide or act.** No made-up numbers, dead links or decoration.

## Data

- **App data comes from the Everglow API**, under `/admin`. This repo never connects to the app's database.
- **The issue tracker is the one thing kept here,** in its own Postgres. It never holds anything about the app's users. Read [docs/work-model.md](docs/work-model.md) before changing it, and [docs/mcp.md](docs/mcp.md) before changing what AI agents can do.
- **The API decides who may do what.** Hiding a button is for clarity, never for safety.
- **The API is called from the server.** Its access token never reaches the browser.
- **The API client** goes in `lib/api/generated/`, is generated from the API's OpenAPI spec with only the routes the dashboard uses, and is never edited by hand. The pull request that updates it names the spec's commit.

## Secrets and privacy

- No secret, real name, real photo, email address or production id in the repo, its tests or its screenshots.
- A new environment variable goes in `lib/env.ts` and `.env.example` in the same change, without its value. Only variables that are safe to publish may start with `NEXT_PUBLIC_`.
- Never log personal data, tokens or request bodies.
- Never cache, prefetch or save the evidence on a report.
- No analytics or tracking scripts.

## Before you push

Run `pnpm check`. It runs what CI runs, except the secret scan and the database tests. After a change to `features/work/` or `prisma/`, also run `pnpm test:db`.
