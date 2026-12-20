# Agent conventions (Everglow)

Shared process docs live in [`.context/`](.context/). Read the matching file in full before doing that work. Do not duplicate those prompts into personal rules or tool-specific copies.

| When you…                                                                          | Read and follow                                                                        |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Create, search, update, or link a Linear issue                                     | [`.context/linear-issue-generator.md`](.context/linear-issue-generator.md)             |
| Name a git branch                                                                  | [`.context/git-branch-names.md`](.context/git-branch-names.md)                         |
| Split work into reviewable PRs or open more than one PR for an issue               | [`.context/stacked-prs.md`](.context/stacked-prs.md)                                   |
| Write a PR title/body or run `gh pr create` / `gh stack submit` (title = subject)  | [`.context/pr-description-generator.md`](.context/pr-description-generator.md)         |
| Write the squash-merge commit **body** (under the PR title; no new subject line)   | [`.context/commit-description-generator.md`](.context/commit-description-generator.md) |
| Open a **revert** PR (title `revert: ` + original subject; body `Revert #N` … hash) | Both files above (revert sections); match recent merges such as #503 / #504            |
| Look up product or architecture that spans packages                                | [`docs/`](docs/)                                                                           |
| Build or compare a screen against the contact-sheet drawings                       | `design/` (local copy, gitignored): `design/flow-NN.html` is chapter NN; open `design/index.html` for the canvas. If it is missing, ask for the "Everglow Design" folder. Use drawings to build and review UI; do **not** put chapter or frame numbers (`12.2`, `07.1`, …) in source comments, JSDoc, or test names — they drift when the design set changes. Describe behavior in plain language instead (see [mobile/docs/code-conventions.md](mobile/docs/code-conventions.md)). |
| Add or restyle a mobile control                                                   | Search [`mobile/components/ui/`](mobile/components/ui/) and reuse the existing control. A new look for the same job belongs there, not in a per-screen wrapper. Full rule: [Shared UI](mobile/docs/code-conventions.md#components-shared-ui). |
| Add or change a mobile bottom sheet                                               | [`mobile/docs/bottom-sheets.md`](mobile/docs/bottom-sheets.md) — three kinds (`task`, `confirm`, `action`); sizes in [`mobile/docs/ui-scale.md`](mobile/docs/ui-scale.md) |

## Non-negotiables

- Work is tracked in **Linear** (team Everglow, keys `EV-N`), not GitHub Issues. If a task has no issue, search first, then create one and tell the requester the key.
- **Issues are not PRs.** One `EV-N` may ship as several pull requests when that is clearer to review. Every PR still links its issue (`Part of` or `Closes [EV-N](…)`), and each PR is attached on the Linear issue.
- Prefer **stacked PRs** for large or multi-layer AI-generated changes so each diff is a coherent unit a developer can understand. Create stacks with `gh stack` from the start (see [`.context/stacked-prs.md`](.context/stacked-prs.md)); do not open independent PRs and assemble the stack later on the GitHub website.
- **Conventional Commits apply only to the PR title** (the squash subject on `main`). Feature-branch commits are throwaway after squash, but while the PR is open each commit is one logical step — do not cram a multi-step change into one commit. Subject: **starts with a lowercase letter**, no trailing period, no `feat:`/`fix:` prefix (full shape in [pr-description-generator.md](.context/pr-description-generator.md)). The squash body is [commit-description-generator.md](.context/commit-description-generator.md). **Reverts** use Angular form: title `revert: ` + the original subject (50-character cap does not apply); squash body starts with `Revert #N` and ends with `This reverts commit <hash>.` (details in those two files).
- **A PR that changes how the app or the website looks shows it**: before and after screenshots in the body, taken with the same made-up data ([how](.context/pr-description-generator.md)).
- No coding-agent stamps on issues, pull requests, or commits. Forbidden text and the check that strips a stamp the tool injects are in [pr-description-generator.md](.context/pr-description-generator.md).

## Cursor

- Project plugins in [`.cursor/settings.json`](.cursor/settings.json): **Linear** (issues) and **Auth0** (auth guidance). Authenticate each once so they work from chat.
- If Linear is not authenticated, say so and still draft the issue to the template so a person can paste it.
- After an agent edits a file, [`.cursor/hooks/format.sh`](.cursor/hooks/format.sh) runs that package's Prettier (see [`.cursor/hooks.json`](.cursor/hooks.json)). Fail-open; does not replace a PR-time lint check.
