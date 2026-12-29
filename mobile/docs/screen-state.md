# Screen state and error pages

How the mobile app displays loading and failed-load states using `ScreenState` and `useLoadFailure`. For how API failures are normalized and translated into messages, see [Exception handling](./exception-handling.md).

## Why `ScreenState` exists

Source: [`components/ui/screen-state.tsx`](../components/ui/screen-state.tsx).

Screens that fetch data share the same two non-content states: **loading** and **failed load**. `ScreenState` gives every screen the same look and recovery flow:

- **Loading** (`state="loading"`): a labelled spinner.
- **Error** (`state="error"`): a short label, the error message, and a **Try again** button when that can help (plus a back button in full-screen mode so a failed screen is never a dead end).

Using `ScreenState` avoids showing a native alert that dismisses the screen or falling through to an empty state ("No events yet") when a request actually failed.

## Full-screen vs inline

`ScreenState` supports two layouts:

- **Full-screen** (default): takes over the whole screen with its own top bar and optional `onBack`. Use this when the screen cannot render anything useful until its data loads (for example, an event detail or invite screen).
- **Inline** (`inline`): renders inside a screen that already draws its own header and navigation chrome (for example, Home). It omits the top bar and uses a lighter retry button.

## Pairing with `useLoadFailure`

Source: [`hooks/use-load-failure.ts`](../hooks/use-load-failure.ts).

`useLoadFailure(queries, hasContent)` turns one or more TanStack Query results into `{ offline, message, refused }` or `null`:

- Returns `null` while loading normally, when the query succeeded, or when `hasContent` is `true` (so a failed background refresh does not wipe out already-loaded content).
- `offline` means the phone has no network. When it has one and nothing answers, or the answer is a 502, 503 or 504, the message is "Can’t reach Everglow. Try again in a moment."
- Treats a paused first load (when the device is offline) as an offline failure instead of spinning forever.
- Resolves API errors through `getErrorMessage` so screens never display raw server messages.

When `useLoadFailure` returns a value, pass its `message` and `offline` flag straight into `<ScreenState state="error" ... />`. When `offline` is `true`, `ScreenState` automatically switches to the standard offline copy.

`refused` means the API answered 403 or 404, so trying again can't help. An event's pages pass the failure through [`eventLoadFailed`](../features/events/lib/event-load-failed.ts), which then says "You can't open this event" with the way Home instead of Try again. A list inside a page leaves out `onRetry`.

## How different errors are displayed

| Situation                                             | What to show                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Initial load failed, no screen chrome                 | Full-screen `ScreenState` (`state="error"`, with `onBack` when applicable)                                                     |
| The API answers 403 or 404 for an event               | `ScreenState` with `eventLoadFailed`: no Try again, a button back to Home                                                      |
| Initial load failed, screen has its own header/chrome | Inline `ScreenState` (`inline`, `state="error"`)                                                                               |
| Offline or refresh failed, cached data is on screen   | Keep showing the data; show an offline banner or alert for the refresh error                                                   |
| App cannot reach the API on startup                   | `CantConnectScreen` (`components/cant-connect-screen.tsx`), with "Sign in again" when the login can't be checked               |
| User action / form submit failed                      | Form field error or alert (see [Exception handling](./exception-handling.md) and [Forms](./forms.md))                          |
| A screen throws while rendering                       | Route error boundary, which renders this same full-screen error (see [Render crashes](./exception-handling.md#render-crashes)) |
