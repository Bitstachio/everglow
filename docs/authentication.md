# Authentication

This document explains how Everglow authenticates API requests, why we outsource login to Auth0, how just-in-time (JIT) user provisioning works, and why we keep a tombstone of deleted identities. It is written for engineers who will touch auth or account deletion.

Related: [Account deletion](./account-deletion.md) covers the dual-store delete saga (Auth0 + application database). [Credential changes](./credential-changes.md) covers password and email. This document covers the request path, the JWT resurrection hole that deletion alone does not close, and how the phone signs out (section 11).

---

## 1. What we outsource vs what we own

**Auth0 (identity provider)** owns:

- signup and login UX
- password / social credentials
- issuing and signing access tokens (JWTs)
- publishing public keys (JWKS) so we can verify those tokens

**Everglow** owns:

- the application `User` row and related app data
- authorization (what this user may do once we know who they are)
- mapping an Auth0 identity (`sub`) to our internal user id

We do not store passwords or implement our own login protocol. A valid Bearer JWT means Auth0 asserts that this `sub` is a real, currently non-expired session for our API audience. It does **not** by itself mean “this person still has an Everglow account we should treat as active.” That second fact lives in the application database (and, after deletion, in the tombstone store described below).

---

## 2. Request path

Guarded routes use `JwtAuthGuard`. On each authenticated request:

1. Extract the Bearer token from the `Authorization` header.
2. Verify the JWT cryptographically:
   - RS256, with the key the token's `kid` names in Auth0's key set (§2.1)
   - expected `audience` and `issuer`
   - `exp` must be respected (`ignoreExpiration: false`)
3. Run `JwtStrategy.validate` with the payload. It first checks whose token it is (§2.2): the grant is not client-credentials, `azp` is the mobile app's client id or the admin dashboard's, and the route takes that one's tokens. Nothing is provisioned for a token that fails this.
4. Resolve who it is. On the app's routes that is a `User`, via `UsersService.resolveByProviderSub(payload.sub)`. Under `/admin` it is a `Staff` row with that `providerSub` that isn't disabled; none is ever created.
5. Attach `{ id, sub }` to the request (`AuthenticatedUser`): our UUID, of the `User` or the `Staff` row, plus the Auth0 subject.

Controllers then use `@CurrentUser()` for the app user id. Authorization (CASL, etc.) builds on that id, not on raw Auth0 claims alone.

If any step fails, the answer is 401 `UNAUTHORIZED` and the app signs the user out, except for a token of the wrong kind for the route, which is 403 `TOKEN_NOT_FOR_ROUTE` (§2.2). The request's log line says why in `errorReason`. It is passport's reason, with the issuer and audience the token claims, the client check's reason from step 3, or the account's reason from step 4. Passport's reasons are: no token, expired (and when), malformed, an algorithm other than RS256 (`invalid algorithm`, logged before any key is looked up), bad signature, a key id the key set doesn't have (or none), wrong audience, or wrong issuer. The client check's are a machine-to-machine token, or a token issued to another client (named). The account's reason is a token issued before the deletion.

An account whose deletion has started also answers 401, with the code `ACCOUNT_DELETION_IN_PROGRESS` instead of `UNAUTHORIZED`, on every route outside `/admin` but `DELETE /users/me`, which lets it resume the deletion ([account-deletion.md §4](./account-deletion.md#retrying-and-who-runs-a-deletion)). `resolveByProviderSub` returns the row as it is and `JwtAuthGuard` refuses it unless the route is marked `@AllowDeletionInProgress()`. The status stays 401 so any client signs out; the code lets the app say why and clear the phone for good.

A token left over from a deleted account answers 401 `ACCOUNT_DELETED` on every route outside `/admin` (§6). Only someone holding a token Auth0 signed for that identity can see it, so it tells nobody else anything.

The one exception is a token the API couldn't check at all, because Auth0's signing keys have never loaded since the process started: Auth0 or the network was down at boot and still is, or the set it serves has no usable key. That answers 503 with the generic `INTERNAL_ERROR`, so the app keeps the session and offers a retry. A 401 there would sign everyone out during an Auth0 outage. The 503 is logged as `request.unhandled_error`, which pages (`api/docs/alerting.md`). Once a key set has loaded, a failed refresh keeps it, so an Auth0 outage after boot is not a 503.

```text
Request + Bearer JWT
  → key lookup by kid / signature / aud / iss / exp checks
  → azp is the app (or the dashboard, under /admin), not client-credentials
  → resolveByProviderSub(sub)   (under /admin: the Staff row, never created)
  → request.user = { id, sub }
  → controller / policies
```

### 2.1 Signing keys

`SigningKeySet` (`api/src/auth/signing-key-set.ts`) holds Auth0's whole key set (JWKS) and looks a token's `kid` up locally, the semantics of jose's `createRemoteJWKSet`:

- **Warm-up at boot.** The set is fetched when the app starts. A failure is logged (`auth.signing_keys.fetch_failed`) and does not stop the boot; the first token retries, at most every 5 seconds until a set has loaded.
- **Unknown key id.** Refused with 401 and no fetch within the 30-second cooldown since the last fetch. After it, the first such token triggers one refetch (that is how a key Auth0 rotated in is picked up), and every token in flight shares it. A flood of forged key ids therefore costs at most one fetch per 30 seconds and never stops the real key from working.
- **Freshness.** A set older than 10 minutes is refreshed in the background on the next request, so a key Auth0 revoked stops being accepted.
- **Failure after load.** A refresh that fails keeps the loaded set and is logged at `warn`.
- **No usable key.** A published key without a `kid` is ignored. A set with no other key counts as a failed fetch, never as an empty set: the last good set is kept, and the answer is 503 when there is none. Taking it would answer 401 to every token and sign everyone out.
- **No `kid`.** Refused with 401: Auth0 always names the key.

This replaced jwks-rsa's per-`kid` cache and its limit of 5 fetches a minute. An unknown `kid` always missed that cache and spent a fetch, so about six forged tokens a minute were enough to answer 503 to every real request once the real key's entry expired. jwks-rsa still does the fetching and key import (`JwksClient.getSigningKeys`); jose itself is ESM-only, which the API's Jest setup can't load.

### 2.2 Whose tokens each route takes

Any application in the tenant that is allowed to call our API audience can get a token for it, including machine-to-machine applications with the client-credentials grant (their `sub` ends in `@clients`). Signature, issuer and audience don't tell those apart from a person's session, and JIT provisioning (§4) would give each one a `User` row. So `JwtStrategy.validate` refuses with 401, before resolving anyone:

- a token whose `gty` is `client-credentials`;
- a token whose `azp` (the client it was issued to) is neither `AUTH0_NATIVE_CLIENT_ID`, the mobile app's client id (the app's `EXPO_PUBLIC_AUTH0_CLIENT_ID`), nor `AUTH0_ADMIN_CLIENT_ID`, the admin dashboard's. The API does not start without the first, and the second is optional. They can't be the same.

Those two open different routes:

| Token                         | Routes under `/admin`                                                 | Every other route         |
| ----------------------------- | --------------------------------------------------------------------- | ------------------------- |
| The mobile app's              | 403 `TOKEN_NOT_FOR_ROUTE` (accepted while no dashboard is configured) | accepted                  |
| The dashboard's               | accepted                                                              | 403 `TOKEN_NOT_FOR_ROUTE` |
| Machine-to-machine, any other | 401 `UNAUTHORIZED`                                                    | 401 `UNAUTHORIZED`        |

- **A route takes the app's tokens unless its controller says otherwise**, with `@DashboardOnly()`. Every controller under `/admin` carries it and no other does; `route-contract.integration.spec.ts` checks both, so a new admin controller can't forget it.
- **The wrong kind is 403, not 401.** The token is good and we know who holds it, but signing in again would bring the same kind of token. A 401 would sign the phone app's user out, and send the dashboard round its sign-in for ever. The refusal comes before anyone is looked up, and the log line says which kind came to which route.
- **Under `/admin` the caller is a staff member, not a user of the app.** `JwtStrategy` looks for a `Staff` row with the token's `sub`, and never creates a row in either table. Anyone who isn't staff, or was disabled, gets 403 `PLATFORM_MODERATOR_ONLY`, whatever account they have in the app. That account's rules don't hold here: staff who were suspended in the app, or deleted their account there, still come in. `Staff` is read on every request ([moderation.md §8](./moderation.md#8-platform-tools)), so disabling someone works at once.
- **While `AUTH0_ADMIN_CLIENT_ID` is not set**, `/admin` takes the app's tokens, and looks for staff with them in the same way. The API logs `auth.dashboard_client.not_configured` once at boot. This is for environments with no dashboard yet, where moderators work by hand with an app token. Setting it ends that at once. Production (`APP_ENV`) doesn't start without it.

The management client the API itself uses (`AUTH0_MANAGEMENT_CLIENT_ID`) calls Auth0, not us, so it is unaffected.

**Owner step: separate the environments.** The `azp` check does not separate environments. Staging's Render file (`api/render/staging.yaml`) uses `everglow-staging.us.auth0.com`, audience `https://api-staging.everglow.social`, and that tenant's mobile client. Local development stays on the development tenant. A staging deploy and the build that talks to it must name the same tenant, or login succeeds in Auth0 and the API answers 401. Production still needs its own values when that environment exists: tenant `everglow-production.us.auth0.com`, audience `https://api.everglow.social`, and that tenant's mobile client. In each API's Machine to Machine Applications tab, authorize none.

**Owner step: the dashboard's Auth0 application.** The steps, and what each staff member needs, are in [moderation-runbook.md](../api/docs/moderation-runbook.md#setting-up-the-dashboards-sign-in).

Related and not built: the password-change ticket is minted on the bearer token alone. Requiring a recent `auth_time` is an open decision in [credential-changes.md](./credential-changes.md) §2.1.

---

## 3. Why an identity provider

Building login ourselves would mean owning credential storage, reset flows, MFA, social connectors, token issuance, and key rotation. Auth0 already does that. We verify tokens locally with JWKS and keep our domain model thin: one stable `providerSub` per Auth0 user, one Everglow `User` per active account.

The trade-off is familiar for dual-store systems: Auth0 and the application database do not share a transaction. Account deletion must coordinate both (see [account-deletion.md](./account-deletion.md)). Auth on the hot path stays simple: verify JWT, resolve app user.

---

## 4. JIT provisioning

On the phone app's first successful authenticated request for an unknown `providerSub`, `resolveByProviderSub` creates the database `User` row. That is **just-in-time (JIT) provisioning**. The admin dashboard's sign-in never does this (§2.2).

```text
find User by providerSub
  → found → return it
  → missing → create User { providerSub } → return it
```

### Why we keep JIT

An alternative is to verify the JWT only and create the user on a separate “bootstrap” or post-registration hook. That splits identity proof from account creation. If Auth0 signup succeeds and the create call fails, the person can hold a valid token but have no Everglow user. Every normal API call then fails until something retries create. That is a **half-registration**: identity exists in Auth0, app account does not.

JIT collapses those steps on the request path we already trust. If the token is valid and we have never seen this `sub`, we create the row as part of resolving the caller. There is no separate provision step that can fail while login still “worked.” Retries of ordinary API traffic finish provisioning naturally.

That convenience is why JIT stays. The cost is that “no row for this `sub`” is ambiguous: it might be a brand-new user, or it might be someone whose row we just deleted while their access token is still valid. Tombstones remove that ambiguity for deleted identities.

---

## 5. The hole: JWT resurrection after delete

Access tokens remain valid until `exp` even after we delete the Auth0 user and the database `User`. Deleting the IdP user stops **new** logins for that identity. It does **not** invalidate JWTs that were already issued.

Without an extra check, this sequence is possible:

1. User deletes their account. Auth0 identity and `User` row are gone.
2. The client (or anything still holding the token) calls the API with the old Bearer JWT.
3. Signature and expiry checks pass.
4. JIT sees an unknown `sub` and **creates a new `User`**, undoing permanent deletion for that identity until the token expires.

Client-side logout on delete helps UX. It is not a security boundary. We cannot assume the token was discarded.

Auth0-first deletion (documented in [account-deletion.md](./account-deletion.md)) prevents resurrection via **fresh** Auth0 login while the IdP user still exists. Tombstones close the remaining case: **in-flight access tokens** after the row is gone.

---

## 6. Tombstones

A **tombstone** is a durable record that this `providerSub` belonged to an account we already deleted. It is not the full user profile. It is enough to answer: “may JIT create a user for this `sub`?”

### Rules

1. When account deletion removes the `User` row, write a `DeletedProviderSub` tombstone in the same database transaction (tombstone first, then delete). The key is a **SHA-256 of the `providerSub`**, not the subject itself: this table outlives the accounts in it, and a readable list of the identities that asked to be forgotten is exactly what it must not become. It answers "have I seen this subject?" without being able to name one. `formerUserId` stays for audit; it is an internal id, not an external identifier.
2. In `resolveByProviderSub`, **before** create:
   - if a live `User` exists and the token's `iat` is before `User.createdAt` (or missing) → check the tombstone and reject with 401 `ACCOUNT_DELETED` if issued before `deletedAt` + 300 seconds, so a pre-deletion token cannot access a re-registered social account
   - if a live `User` exists → return it; when its `deletionStartedAt` is set the guard answers 401 `ACCOUNT_DELETION_IN_PROGRESS` on every route but `DELETE /users/me`
   - if a tombstone exists for `sub` **and the token was issued before `deletedAt` + 300 seconds** → do not create; reject with 401 `ACCOUNT_DELETED`
   - if a tombstone exists and the token was issued **more than 300 seconds after** `deletedAt` → the person signed in again, so JIT create a fresh account (see below)
   - otherwise → JIT create as today (real first login)
3. Keep tombstones at least as long as the maximum access-token lifetime we issue. After that window, an old JWT cannot authenticate anyway. A tombstone is personal data (a hash of a stable social identifier plus the former user id), so it also has a maximum: the account-deletion reconciler deletes it **30 days** after `deletedAt` (`TOMBSTONE_RETENTION_DAYS`, a wide margin over Auth0's 24-hour default), unless it carries a suspension or an event ban. Those stay at least `REPORT_RETENTION_DAYS` (1 year) after the deletion, and for as long as any report about the account is kept (open, within its retention window, or held). Details and the legal basis are in [account-deletion.md §6a](./account-deletion.md#6a-what-happens-to-the-accounts-data).

Mid-deletion rows that still exist (`deletionStartedAt` set) are rejected on the resolve path before the hard delete and tombstone. See [account-deletion.md](./account-deletion.md).

### Re-registration after delete

Tombstones are keyed by Auth0 `providerSub`, not by email or “this human forever.”

For a **database connection** (email and password), a later signup creates a new Auth0 identity and therefore a new `sub`. That new `sub` has no tombstone, so JIT creates a fresh Everglow user.

For a **social connection** (Google, Apple), it does not work that way. Auth0 derives the `sub` from the provider's stable user id, so `google-oauth2|1234` is the same before and after we delete the Auth0 user. Signing in with the same Google account produces the **same** `sub`, hits the tombstone, and would lock that person out of the product for good. Universal Login offers whichever connections the tenant enables, so this is not hypothetical.

The `iat` comparison is what separates the two cases. A tombstone blocks the tokens the deleted account left behind, not the person:

- a token minted **before** `deletedAt` is a leftover of the deleted account → reject
- a token minted **after** `deletedAt` means they passed Auth0 login again → a real new sign-in, so provision a fresh, empty account

Empty, but not a clean slate: if the deleted account was suspended or banned from events, the tombstone carries those, and the new account is created already suspended and banned again from events that still exist, in the same transaction ([account-deletion.md §6a](./account-deletion.md#6a-what-happens-to-the-accounts-data)). Otherwise deleting and signing in again would undo a platform suspension in two taps.

`iat` is Auth0's clock and `deletedAt` is ours, so the comparison allows a margin of 300 seconds (`TOMBSTONE_CLOCK_SKEW_SECONDS`): a token minted just before the deletion by a clock running ahead could otherwise read as minted after it, and recreate the account the person just deleted. The cost is that someone who signs in again within five minutes of deleting is refused once and has to sign in again.

The deletion timestamp is refreshed whenever the same subject is tombstoned again, so a second deletion is judged against the second timestamp rather than the first.

A token with no `iat` cannot be placed in time and is refused. Auth0 always sets it.

---

## 7. Mental model

| Fact                                                      | Who decides                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------- |
| “This token is a valid Auth0 access token for our API”    | JWT verification (JWKS, aud, iss, exp)                            |
| “This `sub` should have an Everglow account right now”    | Database `User`, constrained by tombstones and deletion flags     |
| “Create an account because we have never seen this `sub`” | JIT in `resolveByProviderSub`, only when no user and no tombstone |

Valid JWT proves identity. Tombstone proves we already honored a delete for that identity. JIT creates only when both “no user” and “not deleted” are true.

---

## 8. Why not “pending → third party → confirm → ready” like photos?

Photo upload uses a reservation pattern (see [photos-architecture.md](./photos-architecture.md)):

```text
1. API inserts a Photo row (PENDING) and reserves quota
2. Client uploads bytes to S3 with a presigned URL
3. Client calls confirm; API checks S3 and flips the row to READY (or cleans up)
```

That fits photos because **Everglow starts the dual-store work**. We need a local row and a storage key before the external write. S3 can succeed or fail independently. Confirm answers “did the bytes actually land?” Pending is meaningful: the slot exists, the object might not.

Registration with Auth0 is the **other way around**:

```text
1. User signs up / logs in in Auth0 (IdP finishes first)
2. Client receives a JWT
3. First authenticated API call JIT-creates the User row
```

We do not call Auth0 to create the identity as part of an Everglow-orchestrated signup. Auth0 Universal Login (or the SDK) creates the identity **before** our API is involved. By the time we see a request, the third-party step has already succeeded, and the JWT is the proof. There is nothing left to “confirm” with Auth0 for basic provisioning.

A `PENDING` user row before Auth0 would also have no natural key. `providerSub` does not exist until Auth0 creates the user. You would invent a temporary id, then somehow bind it after login. That adds a state machine without removing the dual-store problem; it mostly invents half-states we avoid with JIT.

|                                    | Photos + S3                      | Users + Auth0                        |
| ---------------------------------- | -------------------------------- | ------------------------------------ |
| Who starts?                        | Our API (mint slot, then upload) | Auth0 (login, then our API)          |
| What can fail after local write?   | S3 PUT missing or mismatched     | N/A on first login: IdP already done |
| Proof the external side worked     | `HeadObject` on confirm          | Valid JWT on the request             |
| Local row before external success? | Yes (PENDING + quota)            | No useful `providerSub` yet          |
| Pattern we use                     | Reserve → upload → confirm       | JIT create after JWT verifies        |

The photo pattern is for **we reserved locally, then asked the outside world to finish**. Registration is **outside world already finished, then we create locally**. JIT is the small local write after proof we already trust.

Account **deletion** is closer in spirit to a saga across two stores (flags, Auth0 delete, then database delete). That is documented in [account-deletion.md](./account-deletion.md). Signup does not need the same pending/ready machine.

---

## 9. What we are optimizing for

1. **No half-registration** on first use: valid token plus unknown `sub` provisions the app user on the same path.
2. **No JWT resurrection** after delete: a still-valid access token must not recreate a tombstoned `providerSub`.
3. **Clear ownership**: Auth0 for credentials and tokens; Everglow for app users, authorization, and deletion intent.
4. **Re-join via new identity**: a new Auth0 `sub` after a real re-signup can provision a new app user; the old `sub` stays blocked.

Implementation details (table or column names, exact status codes, retention job) live with the users / auth code and can evolve. This document is the why.

---

## 10. Sign in with Apple

Apple login goes through the Auth0 **Apple social connection**; the API never talks to Apple to authenticate anyone. What reaches the API is still an Auth0 access token, so the request path in §2 is unchanged. Three things are specific to Apple.

### 10.1 What the API sees

Auth0 derives the subject from Apple's stable per-team user identifier, so the `sub` (and our `providerSub`) looks like `apple|001234.abcdef0123456789abcdef.0123`. Nothing else about the token differs: same issuer, audience and signing keys. JIT provisioning (§4) creates the `User` row on first request exactly as for any other connection, and `isAppleProviderSub` in `api/src/users/users.constants.ts` is the only place the prefix is inspected.

The access token carries no email or name. Onboarding stays the client's job: `POST /users/me/onboarding` receives the display name and public `username` the person chooses. Login email (including Apple **Hide My Email** relay addresses) stays in Auth0 only; the API does not store a profile email.

### 10.2 Re-signup after delete

Apple's identifier is stable for the same Apple ID and developer team, so after deletion the same `apple|…` `sub` comes back. That is the social-connection case §6 already handles: a token minted after the tombstone's `deletedAt` provisions a fresh account. No Apple-specific rule is needed.

What Apple _does_ need is the token revocation below. Without it the app stays listed under the person's Apple ID as authorised, so their next sign-in skips Apple's consent screen and Apple never re-sends their email or name to Auth0. The Auth0 user is then created without an email, and any email-dependent step in the tenant fails. Revocation resets that, and is also what Apple's App Store review checks.

### 10.3 Token revocation on account deletion

Apple requires apps that offer Sign in with Apple to revoke the user's Apple tokens when the account is deleted (App Store Review Guideline 5.1.1(v); Apple technote TN3194). Auth0 obtained those tokens when it exchanged the authorization code, keeps them on the user's `identities[]` entry for the Apple connection, and **does not revoke them when the user is deleted**. Deleting the Auth0 user simply discards them. So the API revokes first, then deletes:

```text
pre-flight → intent → prep → revoke Apple token (if apple|) → Auth0 delete → tombstone + row delete
```

Implementation:

- `AccountDeletionPreflightService` refuses to start the deletion of an Apple identity (503 `ACCOUNT_DELETION_UNAVAILABLE`) unless the `APPLE_SIWA_*` values are set, the key signs a client secret, and the management client's token carries `read:users` and `read:user_idp_tokens`. Without those the revocation could never happen, and the deletion would go ahead without it.
- `AppleIdentityRevocationService` (users module) decides whether the step applies and what to log. It reads the tokens of every Apple identity on the Auth0 user through `Auth0ManagementService.getIdentityProviderTokens` (one today; more only if accounts are ever linked), prefers each one's refresh token (revoking only the access token leaves the authorisation in place) and calls `AppleSiwaService.revokeToken` for each.
- `AppleSiwaService` (`api/src/sdk/apple`) posts to `https://appleid.apple.com/auth/revoke` with a per-request `client_secret`: an ES256 JWT signed with the Sign in with Apple private key (`signAppleClientSecret`). Apple answers `200` for a token that is already revoked, so the step is idempotent and a resumed saga repeats it safely.
- Failure handling is in [account-deletion.md](./account-deletion.md): Apple unreachable → the saga stops and retries later with the token still in Auth0; Apple refuses or there is no token → logged, deletion continues, and the app's last screen tells a Sign in with Apple account to remove Everglow under Settings → Apple ID → Sign in with Apple if it is still listed.

The client id sent to Apple must be the one Auth0 presented when the person authorised. The mobile app signs in through **Universal Login** (`webAuth.authorize` in `mobile/lib/auth0.ts`), a browser flow, so that is the **Services ID**: the "Client ID" field on the Auth0 Apple connection. The app's bundle identifier (App ID) is only correct for Auth0's native iOS flow, which the app does not use. A mismatch is a `400 invalid_client`, logged and not retried, so the account is deleted but stays authorised under the person's Apple ID. If the app ever moves to the native flow, this value has to change with it.

Nothing here is stored in our database: no Apple tokens, no new columns. Apple's own user identifier only ever appears inside `providerSub`.

### 10.4 Tenant and portal setup (outside this repository)

Auth0 Dashboard:

1. **Authentication → Social → Apple**: Client ID (the Services ID, which is also `APPLE_SIWA_CLIENT_ID`), Team ID, Key ID and the .p8 signing key. Enable the connection for the mobile application. The iOS settings (App ID / bundle identifier) only matter for the native flow, which the app does not use.
2. Same connection: turn on storing the Apple refresh token if the setting is offered (Auth0 staff refer to it as "Fetch Refresh Token"). Without it only the access token is available and revocation does not fully unlink the app; the API logs `tokenType: "access_token"` when that happens.
3. **Applications → APIs → Auth0 Management API → Machine to Machine Applications**: the API's management client needs `read:users` and `read:user_idp_tokens` in addition to `delete:users`.

Apple Developer portal:

4. The Sign in with Apple key (Team ID, Key ID, .p8) and the Services ID must match what the connection uses. The API gets the same values as `APPLE_SIWA_TEAM_ID`, `APPLE_SIWA_KEY_ID`, `APPLE_SIWA_PRIVATE_KEY` and `APPLE_SIWA_CLIENT_ID` (see `api/.env.example`).
5. Optional, not required for review: register a server-to-server notification endpoint so Apple's `consent-revoked` and `account-delete` events can start the deletion saga when the person unlinks the app from their Apple ID settings instead of from within the app. Not implemented yet.

Verifying a deployment: delete an Apple-signed-in test account, then check the device's Settings → Apple ID → Sign in with Apple. The app must no longer be listed, and the next sign-in must show Apple's full consent screen again.

---

## 11. Signing out on the phone

The mobile app keeps its Auth0 tokens in react-native-auth0's credentials manager (`mobile/lib/auth0.ts`). The refresh token there renews the access token without a new sign-in, so it is the credential worth stealing. Clearing the credentials manager only forgets it on this phone. A copy taken off the device would keep working until Auth0 expires it.

So a deliberate sign-out (`logout` in `mobile/context/auth-context.tsx`, which `logoutFromAuth0` serves) does three things in order:

```text
revoke the refresh token (POST /oauth/revoke) → clear the Auth0 web session → clear the credentials manager
```

1. **Revoke.** `logoutFromAuth0` reads the stored credentials and calls `auth0.auth.revoke({ refreshToken })`. This is best effort. When it fails (offline, Auth0 unreachable, the token already revoked, or credentials that cannot be read), the app logs `auth.sign_out.revoke_failed` with the error code, never the token, and carries on. The person is not told: they asked to sign out, and the phone signs out either way.
2. **Clear the web session** with `webAuth.clearSession`, so the next Universal Login does not sign the same person straight back in.
3. **Clear the credentials manager**, in a `finally`, so a cancelled or failed step above never leaves tokens on the phone.

The auth context then clears the account (`clearAccount("signedOut")`: the query cache, the session snapshot saved for the next launch, expo-image's caches, `user`, `identity`, a waiting invite, and the upload trays registered in `mobile/lib/account-cleared.ts`). Account deletion signs out the same way, onto Deleted (14.12). The phone's own HTTP cache has nothing to clear: every answer says `Cache-Control: no-store` (`api/src/common/http/answer-headers.middleware.ts`).

A session that ends on its own takes a shorter path, `handleSessionExpired`: a 401 from the API (section 2) or a password change that killed the refresh token ([Credential changes](./credential-changes.md), section 2.1). It clears the credentials manager and the account with reason `sessionExpired`, which keeps unfinished uploads on the phone for the same person, and does not revoke. After a password change Auth0 has already revoked the token. After a 401 the stored tokens are only dropped from the phone. **Sign in again**, offered when the login cannot be checked, takes the same path with reason `sessionLeft`, because nothing said the session is over.

## 12. Opening the app

A launch doesn't wait for the network, and the network going away never signs anyone out.

- **Launch.** `hasValidCredentials` only reads the phone: it is true offline while a refresh token is stored. The auth context then opens Home from the session snapshot the last launch saved (`mobile/lib/session-cache.ts`, described in `mobile/docs/api.md`) and asks `GET /users/me` behind it: at once, when the network is back, on return to the app, and every half minute until it answers. So a suspension or a deletion that happened meanwhile still routes. An error from the API on that reload (a 500, a 429) leaves the person where they are and is tried again; only a 401 ends the session. An account saved as suspended or still onboarding waits for the profile instead, since that may have changed. With no snapshot, for example on the first launch after signing in, it shows "can't connect" with Try again. So it does when the API fails (a 500, a 429): that says nothing about the sign-in, which stays. The page also tries again by itself when the phone reconnects and when the app comes to the front. If that happens while a try is still running, one more follows when it ends. Only a refusal (another 4xx) goes to the welcome.
- **Token renewal.** `getAccessToken` renews an expired access token through the credentials manager. Only a refused login ends the session. `isSessionOver` in `mobile/lib/auth0.ts` is the one rule for that, by the `type` the library gives its errors: `RENEW_FAILED` (Auth0's `invalid_grant` on iOS, `RENEW_FAILED` on Android), `NO_REFRESH_TOKEN`, `NO_CREDENTIALS` and `SESSION_EXPIRED`. Then the request goes out without a token and the usual 401 ends the session. Every other failure (no network, an Auth0 outage, too many requests, a timeout) throws, and the axios interceptor fails the request like a connection error, so it can be tried again and nobody is signed out. Sent without a token, it would answer 401 and sign the person out.
- **Words and the way out.** Offline the app says so. When the phone is online, "can't connect" says what went wrong: nothing answered, Everglow has a problem, or the login can't be checked. Android reports a refusal it doesn't recognise the same way as a server error, so a login that is really over can look like one that can't be checked. Then You > Sign out is the way out; it deletes photos still waiting to upload. For a login that can't be checked, the "can't connect" page at launch has "Sign in again", which ends the session like a 401 and keeps unfinished uploads. When Everglow has a problem, "Use another account" does the same and also switches this phone's notifications off until the next sign-in. Until someone has signed in, also after a restart, the login page then shows (`prompt=login`) instead of signing the same person in again from the browser's session. A small file keeps that wish (`mobile/lib/sign-in-note.ts`), and the next sign-in or sign-up clears it.
- **Identity.** The snapshot opens only for the person Auth0 says is signed in. With a valid access token that is read from the phone. With one due for renewal the launch waits up to a second for Auth0. After that, or offline, the snapshot opens for the person who signed in last on this phone, whose subject the same small file holds until the account leaves. With no such note the app waits for Auth0 and the API. If Auth0 or the profile then names someone else, everything that opened is cleared at once and that person starts over. If Auth0 refuses the renewal, nothing opens until the API has answered. An error from the API (a 500, a 429) opens the snapshot only for the person Auth0 names. If the renewal fails for another reason, the saved session opens as it does offline.
- **No one else's snapshot.** A snapshot whose subject differs from the one Auth0 reports is deleted, not used. It is also deleted on sign-out, at launch when nobody is signed in, and when a sign-in starts. If the file can't be deleted, it is emptied.
