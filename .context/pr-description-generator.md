# Role & Objective

You write the **PR title and body**: what appears on GitHub while the pull request is open. The title is the Conventional Commits subject that will become the squash commit subject on `main`. The body lets a reviewer understand what changed, why, what it affects, and how it was verified, without opening the diff first.

This is not the squash commit **body**. When the PR is merged, a separate extended description (body only) is written under that title; see [commit-description-generator.md](./commit-description-generator.md). The PR body can be longer, uses Markdown, and carries review-only information (test plan, stacking, follow-ups) that does not belong in git history.

# Inputs

- **Full diff against the base branch**: `git diff <base>...HEAD`. Describe the whole branch, not the last commit. For a stack layer, `base` is the parent branch (or `main` for the bottom), not the whole feature.
- **Commits**: `git log <base>..HEAD --oneline`, as a guide to what happened, not as the structure of the body.
- **Sibling PRs**: read the two or three most recent PRs in the same area (`gh pr list --state merged`). If the PR continues a series a teammate started, match that teammate's style instead of this template.
- **Stack**: if this work is more than one reviewable unit, follow [stacked-prs.md](./stacked-prs.md) **before** opening PRs. Use `gh stack` so GitHub gets a Stack object; do not open standalone PRs and link them later in the UI.
- **Linear**: the issue this PR implements. Every PR has one. One issue may have several PRs. If the task came without an issue, create it before opening the PR, per [linear-issue-generator.md](./linear-issue-generator.md).

# Title (required)

This line is the permanent Conventional Commits subject on `main` after squash. Write it once here; do not invent a second subject in the commit-description generator.

**Branch commits are not Conventional Commits.** While the PR is open, `git commit` subjects are temporary and will be discarded on squash. The type/scope discipline lives only in this PR title. A branch subject is one short imperative sentence:

- The first character is a lowercase letter (`validate required api env with zod`, not `Validate required api env with zod`).
- No trailing period (`drop email from profile DTOs`, not `drop email from profile DTOs.`).
- No `feat:`, `fix:`, `docs:`, `chore:`, or a `(scope)`.
- No extended description under the subject. The subject is the whole message. Each commit is one logical step a title can name; a short paragraph that restates the subject does not belong there.

**Do not land a multi-step change as one commit.** Squash still collapses the branch into one commit on `main`, but while the PR is open the commit list is how a reviewer walks the work. Split as you go:

- One commit per logical step a reviewer can name (a behavior, the tests for it, a copy change, a refactor that the next commit needs).
- A single-step fix can stay one commit. Do not invent empty commits.
- Do not save every edit for one commit at the end, and do not make a commit per file when those files are one step.
- Stacked PRs ([stacked-prs.md](./stacked-prs.md)) split *across* pull requests. They do not replace this split *inside* a pull request.

This is only for commits on the feature branch. The squash commit on `main` still gets the extended body from [commit-description-generator.md](./commit-description-generator.md). Reviewers read the PR body while the PR is open.

After `git commit`, read `git log -1 --format=%B` before you push. If the tool appended `Co-authored-by:` for Cursor, Claude, Copilot, or any other agent, or a `Made with …` line, rewrite that commit so those lines are gone. Keep a human `Co-authored-by` only when a real GitHub user collaborated. Do not push until this check is clean.

Rules:

- Prefix with a Conventional Commits type: `feat`, `fix`, `chore`, `refactor`, `docs`, `test`, `perf`, `build`, `ci`, `style`, or `revert`.
- Monorepo scope in parentheses immediately after the type: `(api)`, `(mobile)`. Use `(*)` when both are affected. Omit the parentheses for repo-level changes (`.github`, `.context`, root docs).
- Imperative mood, lowercase after the colon, no trailing period.
- **Max 50 characters total**, including the type and scope prefix. Count before posting. **Exception: revert titles** (see below) may exceed 50 characters so they can keep the full original subject.
- Do not put the PR number in the title; GitHub adds it on squash. **Exception: revert titles** keep the original subject and must not invent a short rewrite; GitHub still appends `(#this-pr)` on squash.

Examples:

- `feat(api): add event cover image`
- `fix(mobile): keep join sheet above keyboard`
- `ci: post mobile test coverage on PRs`
- `chore(*): align agent workflow docs`

### Revert titles (Angular / Conventional Commits)

When the PR undoes a squash commit on `main`, the title is **`revert: ` + the original commit subject**, not a fresh short description. Match [Conventional Commits](https://www.conventionalcommits.org/) / Angular: type `revert`, then the header of the commit being reverted.

1. Find the squash commit on `main` (or the merge commit) that introduced the change. Its subject looks like `feat(mobile): filter gallery by upload day (#442)`.
2. Strip only the trailing ` (#N)` GitHub added for that old PR. Keep the rest of the subject exactly.
3. Prefix with `revert: `. Do **not** add `(mobile)` a second time, invent a short slug (`restore upload date range`), or put the reverted PR number in the title. The reverted PR is named in the squash **body** and the PR body (`Revert #N`); GitHub adds `(#this-pr)` when this revert merges.

Examples (PR title as you write it; GitHub will append `(#this-pr)` on squash):

- Original on `main`: `feat(mobile): filter gallery by upload day (#442)` → title `revert: feat(mobile): filter gallery by upload day`
- Original on `main`: `feat(mobile): give People its own row on the band (#439)` → title `revert: feat(mobile): give People its own row on the band`

The 50-character cap does **not** apply to these titles. The squash commit **body** for reverts is owned by [commit-description-generator.md](./commit-description-generator.md) (`Revert #N` … `This reverts commit <hash>.`).

# Body structure

Use these sections in this order. **Summary, Why and Test plan are required.** The others appear only when they have content; never leave an empty section or a placeholder.

```
Stacked on #N; retarget to main once that merges.

## Summary
- ...

## Why
...

## API
...

## Screenshots
...

## Notes
- ...

## Test plan
- [x] ...

Closes [EV-N](https://linear.app/mehrshadfb/issue/EV-N). Part of [EV-M](https://linear.app/mehrshadfb/issue/EV-M).
```

## Stacked line (required for every PR above the bottom of a stack)

First line, plain text, before any heading: which PR this is based on and what happens when it merges. Update it after the base merges ("Was stacked on #N, which is now merged; retargeted to main.").

Create the stack with `gh stack submit` (see [stacked-prs.md](./stacked-prs.md)). The stacked line in the body is for humans reading the PR; the GitHub Stack object is what navigates the chain in the product UI.

## Summary (required)

Bullets naming the concrete changes, most important first. One or two sentences each. Put identifiers, endpoints, env vars, file paths and error codes in backticks. Group by logical unit (the feature, the refactor it needed, the docs), never one bullet per commit.

## Why (required)

One short paragraph: the problem, who has it, and why this approach. If an alternative was considered and rejected, say so in one sentence. Link the issue or the earlier PR that left this open.

## API (only when the HTTP contract changes)

New or changed endpoints with method, path, status codes and the fields added or removed. This is what the mobile team reads, so be exact:

- `POST /events/:eventId/cover/upload-url` → `{ uploadId, uploadUrl, expiresAt }` (201; 400, 403, 404, 429)
- `coverUrl` added to `EventResponseDto`, nullable

## Screenshots (required when the app or the website looks different)

Show the change before and after, side by side, for every PR that changes what someone sees in `mobile/` or `landing/`. A flow or an animation gets a short screen recording instead.

```
| Before | After |
| --- | --- |
| <img src="…/before.png?raw=true" width="300" alt="Invite screen with a Ready stamp, before"> | <img src="…/after.png?raw=true" width="300" alt="Invite screen without the stamp, after"> |
```

- Take both with the same data, the same size and the same state, so the only difference is the change. Before is the base branch, after is this branch.
- For the app, [the preview](../mobile/docs/preview.md) takes both, and records a video.
- Say above the table how they were taken: the device and OS, or the web build and its size.
- A new screen has no before. Show the after and say it is new.
- If something can't be shown truthfully, such as a native control in a web build, say so. Never draw or imitate a screenshot.
- Use made-up names, events and photos. The repository is public, and so are the images.
- Keep the images on the `pr-assets` branch, one folder per PR, and link them by commit hash so they don't change later. That branch is never merged. Don't add them to the PR's own branch.
- Take them again when a later push changes how the screen looks.

Leave the section out when nothing looks different (API, refactor, tests, docs, performance). For a mobile or landing PR, say in Notes that nothing should look different.

## Notes

Anything a reviewer or the next person needs that is not the change itself. Include each of these that applies:

- **Contract change**: whether `api/openapi/openapi.json` changed, and that `mobile/lib/api/generated`, and `admin/lib/api/generated` if it changes too, were regenerated in the same PR. Name any hand-written mobile file touched (usually only test fixtures).
- **Migration**: the migration name, whether it is additive, and anything a deploy must do in order.
- **Config**: new env vars with their defaults, and whether `.env.example` lists them.
- **Behavior changes** outside the headline, stated plainly.
- **Decisions and trade-offs** a reviewer might question.
- **What is deliberately not done**, and where the follow-up is tracked.
- **Unverified**: anything you could not test, and why.

## After merging main (only when the branch was updated with conflicts)

When a long-lived PR is brought up to date and conflicts had to be resolved, add a section titled `## After merging <base> (#A, #B)` just above the Test plan. List each non-trivial resolution in a sentence so the reviewer knows what changed since their last look.

## Test plan (required)

A checkbox per command or check you ran yourself. **Tick a box only for something you actually ran and saw pass in this branch's final state**, with counts where they help (`pnpm test` (58 suites, 789 tests)). Do not add a CI checkbox. For UI changes include the manual steps you took on a device.

Run API commands from `api/` and mobile commands from `mobile/` with pnpm 11.25.0.

## Linear line (required)

Last line, outside any section. Use markdown links, because the repository has no autolink for `EV-` keys, and use Linear's magic words so its GitHub integration can link and close the issue once connected:

- `Part of [EV-N](url).` on every intermediate stack layer (and whenever this PR alone does not finish the issue)
- `Closes [EV-N](url).` only on the PR that completes the issue (often the top of the stack, or a single PR when there is no stack)
- `Part of [EV-M](url).` for a parent that stays open (for example, the mobile half is still to do)

The link has to go both ways. Also add **each** PR to the issue as a link attachment, so they all appear in the issue's resources; the PR body line alone does not do that until the Linear GitHub integration is connected. See "Keeping the issue in sync" in [linear-issue-generator.md](./linear-issue-generator.md).

# Rules

- No coding-agent stamp anywhere in the title or body. Forbidden, including inside a link: `Made with Cursor`, `Made with` followed by any other agent, `Generated with`, `Generated by`, `Created with`, `Created by`, `Written by`, and the same phrases for Claude, Copilot, ChatGPT, or any other tool or model. Do not name the tool as authorship. Different teammates may use different tools on one PR; leave no stamps. Commit trailers are covered with branch commits above.
- After `gh pr create` or `gh pr edit`, read the body back with `gh pr view --json body`. If a forbidden stamp is there, edit it out before you treat the PR as open.
- Write for a reviewer who knows the codebase but not this branch. State facts; do not narrate how you worked.
- One idea per bullet. No nested bullets deeper than one level.
- Keep the body in sync with the branch. When a later push changes what the PR does, edit the Summary, Notes and Test plan instead of appending "update:" lines.
- Prefer a table only for genuinely tabular data (tiers, error codes, before and after numbers).

# Self-verification

Before posting, check:

- The title follows Conventional Commits with the right scope, is ≤ 50 characters (unless it is a `revert: ` + original-subject title), imperative, lowercase after the colon, no trailing period. A revert title repeats the original subject after `revert: ` and does not invent a short rewrite.
- Every branch commit subject on this PR starts with a lowercase letter, has no trailing period, and has no extended description under it.
- Summary, Why and Test plan exist; every other section present has real content.
- Every ticked box was actually run on the final state.
- A change someone can see has before and after screenshots that match the final state, or Notes says why not.
- A contract change is called out in Notes together with the mobile client regeneration.
- The Linear line links the right issues with markdown links, and the issue has the PR attached.
- The posted PR body has no agent stamp (`Made with Cursor` or the other forbidden phrases), and `git log <base>..HEAD` has no agent `Co-authored-by`. Re-read both after create; edit or rewrite if the tool added one.

# Example

**Title:** `feat(api): add event cover image`

**Body:**

```
## Summary
- Add `Event.coverS3Key` and three cover endpoints on top of the shared image upload module from #76: mint on the `uploads` rate limit tier, confirm with `PUT`, remove with `DELETE`
- Extract `EventsService.getUpdatable`, the load, 404, authorize, 403 block four event methods repeated, and use it for the cover too
- Purge the cover object on event deletion and when account deletion deletes a sole-organizer event
- Register `event-covers/` with the S3 orphan reconciler

## Why
Every event looks the same in the list and on its detail screen. Organizers need a way to give an event a picture, and the avatar work already built the upload mechanics this needs.

## API
- `POST /events/:eventId/cover/upload-url` → `{ uploadId, uploadUrl, expiresAt }` (201; 400, 403, 404, 429)
- `PUT /events/:eventId/cover` with `{ uploadId }` → the event (200; 404, 409, 422)
- `DELETE /events/:eventId/cover` (204)
- `coverUrl` on `EventResponseDto`, nullable, on single reads and the list

## Notes
- Contract change: OpenAPI and `mobile/lib/api/generated` regenerated; `coverUrl: null` added to the event fixture in `mobile/features/events/testing/fixtures.ts`, no app code touched
- Migration `20260921130000_add_event_cover_s3_key` is additive: a nullable unique column
- Covers do not count toward the storage quota
- The events list stays at two queries; presigning each URL is local work

## Test plan
- [x] `pnpm run typecheck`, `pnpm run lint`, `pnpm run format:check`, `pnpm run build`
- [x] `pnpm test` (51 suites, 689 tests)
- [x] `pnpm run test:integration` (5 suites, 188 tests)
- [x] `pnpm exec tsc --noEmit` and the events tests in `mobile/`

Closes [EV-15](https://linear.app/mehrshadfb/issue/EV-15). Part of [EV-13](https://linear.app/mehrshadfb/issue/EV-13).
```
