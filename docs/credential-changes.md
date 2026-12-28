# Credential changes

This document is the structure for change password and change email. Follow it when implementing either flow. It is written for engineers working on the app, the API, or the Auth0 tenant.

The app does not store a password, and it does not treat a sign-in email as profile data. Auth0 holds both. The screen reads the address from the ID token Auth0 issued at sign-in (`identity` from `useAuth()`), not from the Everglow user payload.

---

## 1. What each side owns

**Auth0** owns the password and the sign-in email. The password is typed on an Auth0 page. The new email is submitted to Auth0 by our API, because a native app cannot call the Management API itself.

**The API** checks that this identity is allowed to change credentials, mints a password-change ticket, and forwards an email change. It does not accept a password, and it does not write the new email into the application database.

**The app** starts a password change, collects a new email address, and displays the email Auth0 already gave it. It must not hold a Management API credential, and it must not send a new password to the API.

```text
Password (signed in)     app → API (ticket only) → Auth0 page collects the password
Password (signed out)    Auth0 Universal Login "Forgot password?" (opened by Log In)
Email                    app → API → Auth0 Management API
```

Only a database identity can do either. The Auth0 `sub` looks like `auth0|…`. Apple (`apple|…`) and every other social connection have no password, and the email belongs to the identity provider. Hide both Security rows for those users.

The auth context (`mobile/context/auth-context.tsx`) keeps that identity: `sub`, `email` and `name` from the ID token, set at sign-in or launch and cleared at every sign-out. Read it with `useAuth().identity`, as onboarding (`mobile/features/profile/onboarding-draft.tsx`) and You do: `sub` decides which rows to show, `email` is the address on the profile. Don't use react-native-auth0's `useAuth0()`: the app signs in through its own client in `mobile/lib/auth0.ts`, which that hook never hears about. Do not add an email field to the Everglow user response to feed the screen.

---

## 2. Change password

There is one password form, and it is Auth0's. There are two ways to open it.

### 2.1 Signed in

Settings → Change Password. The user is already authenticated, so do not ask them to retype an email and do not wait for a message.

1. The app calls the API with the bearer token it already uses.
2. The API confirms the caller is `auth0|…` and asks Auth0 for a password-change ticket (`POST /api/v2/tickets/password-change`) for that user, passing only the native `client_id`. Do not send `result_url` with `client_id` — New Universal Login returns 400 (`result_url cannot be used together with client_id`).
3. The API returns the ticket URL and nothing else. When Auth0 gives no answer within 5 seconds, fails (5xx) or is at its rate limit, the API answers 503, and trying again later can work. When Auth0 refuses the request, it answers 500: the tenant or our settings need fixing. The app gives up on the API after 10 seconds, so it always gets the answer.
4. The app opens the URL in the system browser, the same class of browser Universal Login already uses (`webAuth.authorize` in `mobile/lib/auth0.ts`). Not a WebView.
5. The user types the new password on Auth0's page. After success they dismiss the browser (or tap "Back to app" if the Native application's Application Login URI is set — Auth0 requires `https` for that field). The app then revalidates the local session.

The ticket is the authorization. Auth0 does not ask for the current password. That is intentional: the session proved who they are, and the password never lands in the app or the API.

The ticket lives five minutes (`ttl_sec: 300`, `PASSWORD_CHANGE_TICKET_TTL_SECONDS`), enough to open it straight away. Auth0's default is five days, which would let anyone holding a stolen access token for a few minutes mint a link that sets the password long after the token expired.

**Open decision: require a recent sign-in.** The bearer token is still the only check before minting, so a stolen access token is a password change for as long as it lives. The follow-up is to refuse the ticket unless the token's `auth_time` is recent (for example within the last five minutes), and have the app re-authenticate first (`webAuth.authorize` with `max_age`, or `prompt: "login"`) when it is not. That needs `auth_time` in the access token (an Auth0 Action on the post-login trigger), a new error code the app answers by re-authenticating, and the mobile flow; it is not built yet.

A password change can revoke the refresh token; Auth0's documentation says it may, not that it always does. The access token on the phone keeps working until it expires (24 hours), so reading the stored credentials says nothing about it. When the browser returns, `sessionStillValid` (`mobile/lib/auth0.ts`) forces a renewal. If Auth0 refuses it (`isSessionOver`, the same rule every renewal follows), end the session through the auth context with `useAuth().endExpiredSession()` (`mobile/features/profile/hooks/use-change-password.ts`). It is the same path a 401 takes: it clears the local credentials and the account on this phone (the query cache, `user`, `identity`, a waiting invite, and the `lib/account-cleared.ts` handlers with reason `sessionExpired`), then opens the welcome with the signed-out slip (01.8), which says that the password change signed them out. A renewal that fails for another reason, such as no network, signs nobody out: if the token was revoked, a later renewal is refused and the 401 path ends the session, with a slip that names both reasons a session can end. The same slip shows on the person's other phones. Do not clear the credentials and navigate from the screen: that leaves the old account's cache in memory for the next person who signs in on the phone. Do not try to keep the old session alive either.

The reason is `sessionExpired`, not `signedOut`, so the person's unfinished uploads stay on the phone, scoped to their account, for when they sign back in with the new password. There is nothing to revoke: Auth0 already refused the refresh token. A deliberate sign-out does revoke it (see [Authentication](./authentication.md#11-signing-out-on-the-phone)).

### 2.2 Signed out

Forgot password is Auth0 Universal Login’s own link. Log In opens that hosted page; the app does not add a second forgot-password form on the home screen.

The hosted link emails a reset URL that opens the same password page as the signed-in ticket. On a tenant with `signup_email_code`, it emails a code to type on Auth0's page instead ([Email code at sign-up](../infra/auth0/README.md#email-code-at-sign-up)). The API is not on this path.

### 2.3 Do not build an in-app password form

A screen with Current password, New password, and Confirm password cannot submit those values to Auth0.

The public Authentication API does not accept a new password. The only call that accepts a new password is the Management API, and a native app is not allowed to hold that credential. Sending the fields to the API instead means the server sees the password. We do not do that.

Checking the current password first would mean the legacy Resource Owner Password grant, then a Management API update. That grant is off once MFA or bot detection is on, and it still puts the password on the API. Do not enable it.

---

## 3. Change email

The app cannot do this with Auth0 directly. Auth0's client-facing My Account API covers MFA and linked accounts. It has no scope for the primary email. The only update is the Management API, and a public client cannot request a token for it.

### 3.1 Flow

1. The app shows a native form: one email field. Style it with the app's form system ([Forms](../mobile/docs/forms.md), [UI scale](../mobile/docs/ui-scale.md)). This form is native because it collects an address, not a password, and Auth0 will not accept the address from the app.
2. The app `POST`s the address to the API with the bearer token.
3. The API confirms the caller is `auth0|…`, then tells Auth0 to set `email`, set `email_verified` to `false`, and set `verify_email` to `true`. Auth0 updates the profile and sends its own verification mail. The API writes nothing locally and does not send mail. On a tenant with `signup_email_code`, check first what Auth0 sends here: its guide doesn't say whether it is a link or a code, and a code would need a place to type it.
4. The app refreshes the Auth0 profile and shows `user.email` from that profile.

Social identities, including Sign in with Apple, are rejected. Hide My Email and any other provider address stay in Auth0. The app displays them and does not copy them into profile data.

---

## 4. Styling the Auth0 page

Login, signup, and the password page are the same Universal Login theme. Brand that theme so the password page matches the app. Do not build a React Native password screen to get there.

The hosted page cannot use NativeWind classes. It can use the same tokens. The source of truth is the light values in `mobile/app/global.css`, mirrored in `mobile/theme/tokens.ts`. When a token changes, update the Auth0 theme from those files. Do not pick a nearby hex.

The theme API is one palette. It does not follow the device appearance, so it does not pick up the dark block in `global.css`. Map the light tokens. If the hosted page later has to follow dark mode, that is Advanced Customization (below), still fed from `colorTokens.dark`. Do not invent a second palette.

### 4.1 Token map

Apply this on Auth0's default Universal Login theme (`GET /api/v2/branding/themes/default`, merge, then `PATCH` that theme id). Universal Login renders the default theme only. Creating a second theme does nothing. A PATCH must include every top-level section (`colors`, `fonts`, `borders`, `widget`, `page_background`); a partial body wipes the rest.

Also set the tenant branding `colors.primary` to the accent and `colors.page_background` to the page background, so a Classic leftover does not diverge. The theme is what Universal Login actually paints.

The mapping is implemented in `mobile/theme/auth0-universal-login.ts` and applied with:

```sh
cd api && pnpm run auth0:sync-theme
```

That script reads `colorTokens.light`, PATCHes the default theme (including the app icon at `widget.logo_url`), updates tenant branding colors and `logo_url`, and merges Everglow copy onto the `reset-password` prompt. Re-run it when light tokens change. Do not pick a nearby hex by hand.

The logo defaults to `https://everglow.social/everglow-icon-rounded.svg` (`landing/public/everglow-icon-rounded.svg`, constant `AUTH0_BRANDING_LOGO_URL` in `mobile/theme/auth0-universal-login.ts`). Auth0 recommends SVG for Universal Login logos. Override with `AUTH0_BRANDING_LOGO_URL` in the environment when a tenant needs a different mark. After changing the file under `landing/public/`, wait for the Pages deploy, then re-run the sync.

| App token (`global.css`) | Light value | Auth0 theme field                                                                     |
| ------------------------ | ----------- | ------------------------------------------------------------------------------------- |
| `background`             | `#ffffff`   | `page_background.background_color`, `colors.input_background`                         |
| `surface`                | `#f8fafc`   | `colors.widget_background`                                                            |
| `strong`                 | `#0f172a`   | `colors.header`                                                                       |
| `foreground`             | `#1e293b`   | `colors.body_text`, `colors.input_filled_text`, `colors.secondary_button_label`       |
| `muted`                  | `#64748b`   | `colors.input_labels_placeholders`, `colors.icons`                                    |
| `accent`                 | `#4f46e5`   | `colors.primary_button`, `colors.base_focus_color`, `colors.links_focused_components` |
| `accent-hover`           | `#4338ca`   | `colors.base_hover_color`                                                             |
| `accent-foreground`      | `#ffffff`   | `colors.primary_button_label`                                                         |
| `border`                 | `#e2e8f0`   | `colors.widget_border`, `colors.input_border`, `colors.secondary_button_border`       |
| `danger`                 | `#dc2626`   | `colors.error`                                                                        |
| `success`                | `#16a34a`   | `colors.success`                                                                      |

That mapping matches the app's cards: a `background` page, a `surface` card, a `border` outline, accent buttons with white labels. See [Theme](../mobile/docs/theme.md).

Shape comes from [UI scale](../mobile/docs/ui-scale.md). App controls are 16px radius (`rounded-2xl`); Auth0 allows at most 10px on buttons and inputs, so the sync uses 10 there and 16 on the widget.

| App                          | Auth0                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 16px control radius          | `borders.button_border_radius` and `borders.input_border_radius` = `10` (Auth0 API max; closest to app `rounded-2xl`)         |
| 16px card radius             | `borders.widget_corner_radius` = `16`                                                                                          |
| Rounded controls             | `borders.buttons_style` and `borders.inputs_style` = `rounded`                                                                 |
| 1px card and input border    | `borders.widget_border_weight` and `borders.input_border_weight` = `1`                               |
| 16px body text               | `fonts.reference_text_size` = `16`                                                                   |

Type is Funnel Sans (`font-sans` / FunnelSans-Regular in [UI scale](../mobile/docs/ui-scale.md)). Point `fonts.font_url` at a Funnel Sans woff on a CORS-enabled HTTPS host (Fontsource CDN in `mobile/theme/auth0-universal-login.ts`). Auth0 accepts one face for the whole widget, so titles use Sans too — not Funnel Display. Do not leave Inter on the hosted page after the app switched to Funnel.

Copy on the password screens is the Universal Login text for the `reset-password` prompt. Rewrite the title, button, and errors in our voice. Leave Auth0's own badge alone if the plan will not remove it. Do not add a second "Auth0" label of our own.

### 4.2 What has to be true for the theme to show

Password reset has to be on Universal Login. On the tenant, `change_password.enabled: true` forces the Classic reset page, and the theme is ignored. Login is already Universal Login (`webAuth.authorize` in `mobile/lib/auth0.ts`). Keep reset there too.

A custom domain is required for a page template (the HTML wrapper around the widget). It is not required for the colors, type, radius, or text above. Do not block the theme on a domain.

### 4.3 When the theme is not close enough

The theme still lays the form out as Auth0's centered card. It will not become a native stack screen with a Back row. If that gap is unacceptable, use Advanced Customization for Universal Login and replace the `reset-password` screen with our own web layout.

That screen is still hosted by Auth0. The password is still typed there, and it still never reaches the app or the API. Build it from the same hex values in `mobile/theme/tokens.ts`. For dark mode, switch those values with `prefers-color-scheme` using `colorTokens.dark`. Do not reimplement the screen in React Native.

---

## 5. Rejected approaches

- An in-app current / new / confirm password form.
- The API accepting a password and calling the Management API to set it.
- The Resource Owner Password grant, to "verify the current password."
- The app calling the Management API with a secret or a management token baked into the binary.
- Storing the sign-in email as profile data, or keeping a second "profile email" that does not change sign-in.
- A change-email call that only updates the Everglow user.
- Offering change password or change email to an Apple or other social identity.
- A WebView around the password page.
- A second Auth0 theme, or colors that are not the tokens in `mobile/app/global.css`.
