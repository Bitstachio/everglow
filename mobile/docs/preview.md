# Preview the app in a browser

Use this to see a change in the real app, and to take the pictures and videos a PR needs. It runs the app's own code in Chrome with made-up people, events and photos. It needs no phone, simulator, account or API, and nothing leaves your computer.

It does not replace a phone. See [what it can't show](#what-it-cant-show), and use [E2E](./e2e.md) for those parts.

## Use it

Run these from `mobile/`. You need Google Chrome, and `ffmpeg` for videos.

```sh
pnpm preview build                                  # after every code change; the first takes about a minute
pnpm preview shot /events/event-1/invite            # one picture of a screen
pnpm preview shot /login --signed-out
pnpm preview run scripts/preview/example.ts         # the pictures and the video of a scenario
```

`pnpm preview smoke` runs the smoke tests' flows in the same way: see [Try it in Chrome first](./smoke-tests.md#try-it-in-chrome-first).

Results are in `.preview/out/<name>/`, which git ignores. **Look at every picture before you use it.** A line such as `no answer: POST /events` means that the scenario has to answer that request.

## Write a scenario

Copy [`example.ts`](../scripts/preview/example.ts) to a folder outside the repo and point its imports back to it, or keep it here and don't commit it. A scenario uses the app as a person does:

| Part    | What it does                                                                          |
| ------- | ------------------------------------------------------------------------------------- |
| `world` | Changes the people, events and photos in [`data.ts`](../scripts/preview/data.ts)      |
| `api`   | Answers a request: `{ data }`, `{ code, status }` for an error, or `"offline"`        |
| `setup` | Gets to the screen. Not in the video                                                  |
| `play`  | What the video shows. End with a pause of two seconds. Leave it out for pictures only |

In both, `app` has `open(route)`, `see(words)`, `tap(label or words)`, `type`, `erase`, `scroll(points)`, `drag(label or words, points)`, `pause(ms)` and `picture(name)`. Use `scroll` for a page or a list, and `drag` for what follows a finger, such as a sheet.

## Before and after

Build the commit your branch starts from in a second worktree, then run the same scenario on both. If that commit is older than this tool, update your branch from `main` first.

```sh
git worktree add ../../everglow-before $(git merge-base origin/main HEAD)
(cd ../../everglow-before/mobile && pnpm install --frozen-lockfile && pnpm preview build)
pnpm preview run <scenario.ts> --before ../../everglow-before/mobile
```

Both sides get the same taps at the same moment of the app's clock, so every difference you can see is the change. How to add the results to a PR is in [PR titles and bodies](../../.context/pr-description-generator.md#screenshots-required-when-the-app-or-the-website-looks-different).

## Get to a screen or a state

`event-1` is an open event that you organize, with 24 photos. In `event-2` you are a participant.

| Screen or state                 | How                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Home                            | `/`                                                                                                                             |
| Event, invite, people, settings | `/events/event-1`, then `/invite`, `/people`, `/settings`                                                                       |
| End early, uploads, reports     | `/events/event-1/end-early`, `/uploads`, `/reports`                                                                             |
| Report a photo                  | `/events/event-1/report?photoId=photo-3`                                                                                        |
| New event                       | `/events/create`                                                                                                                |
| Open an invite                  | `/join/k8Qm2`; change `world.invite.state` for a full, closed or removed one                                                    |
| You, usage, blocked people      | `/account-settings`, `/usage`, `/blocked-people`                                                                                |
| Notifications on, or not asked  | `notifications: "allowed"` or `"notAsked"`; the phone has refused them otherwise                                                |
| Delete account                  | `/delete-account`                                                                                                               |
| Sign in                         | `/login` with `signedIn: false`                                                                                                 |
| Sign-up                         | `world: { me: newPerson() }`, then `/`                                                                                          |
| Suspended account               | `world: { me: person({ suspendedAt: "2026-09-20T12:00:00.000Z" }) }`, then `/`                                                  |
| A closed event, or no photos    | `world: { events: [buildEvent({ galleryState: "CLOSED" })] }`, `world: { events: [buildEvent({ photoCount: 0 })], photos: [] }` |
| An error, or no answer          | Answer the request with `{ code, status }` or `"offline"`; the app retries first, so wait for the words with `see`              |

The design kit (`/design-kit`) only opens in development, so it is not here.

## What it can't show

- The iPhone keyboard, native alerts, date and photo pickers, the camera, share sheets, push and haptics
- Safe areas around the notch and the home bar
- Speed: a video follows the app's own clock, so dropped frames and slow loading don't show
- Small differences in how a phone draws text
- A drawing (`Svg`) placed with `position: "absolute"` and sized in percent: it can look right here and wrong on a phone. Put it in an absolute `View`, as [`arrow-mark.tsx`](../components/ui/arrow-mark.tsx) does

Say in the PR that pictures come from the web build, and check these parts on a device.

## When it breaks

[`stand-ins/`](../scripts/preview/stand-ins) replaces the native modules a browser doesn't have. When the app starts to use a new one, the preview shows an error: add a stand-in and list it in [`metro.config.js`](../scripts/preview/metro.config.js). The made-up data uses the API's types, so `pnpm exec tsc --noEmit -p scripts` says when a contract change needs an update here.
