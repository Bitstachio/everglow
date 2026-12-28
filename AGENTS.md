# Agent conventions (Everglow)

This file is a map. Before you do something listed here, read its guide in full. Each rule lives in one guide: change it there, and do not copy it into this file, personal rules or tool-specific files. If two docs disagree, tell the requester and fix the wrong one.

`api/` is the NestJS API, `mobile/` the Expo app, `landing/` the website, `admin/` the staff dashboard, `functions/` the image worker, `infra/` the Terraform.

## Do the work

| When you…                                                       | Read                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Start any task that changes this repo                           | [How to work on a task](.context/agent-workflow.md)                                                                                                                                                                                                                                                                                                                                        |
| Create, search, update or link an issue                         | [Linear issues](.context/linear-issue-generator.md)                                                                                                                                                                                                                                                                                                                                        |
| Name a branch                                                   | [Branch names](.context/git-branch-names.md)                                                                                                                                                                                                                                                                                                                                               |
| Run the API locally                                             | [Local setup](api/docs/local-setup.md)                                                                                                                                                                                                                                                                                                                                                     |
| Write or run API tests                                          | [API testing](api/docs/testing.md)                                                                                                                                                                                                                                                                                                                                                         |
| Write or run mobile tests                                       | [Mobile testing](mobile/docs/testing.md), and [E2E](mobile/docs/e2e.md) for a device                                                                                                                                                                                                                                                                                                       |
| Change mobile code                                              | [Mobile conventions](mobile/docs/code-conventions.md)                                                                                                                                                                                                                                                                                                                                      |
| See a mobile change in the app, or take its pictures and videos | [Preview](mobile/docs/preview.md)                                                                                                                                                                                                                                                                                                                                                          |
| Add or restyle a mobile control                                 | [Shared UI](mobile/docs/code-conventions.md#components-shared-ui): reuse what is in `mobile/components/ui/`                                                                                                                                                                                                                                                                                |
| Add or change a mobile bottom sheet                             | [Bottom sheets](mobile/docs/bottom-sheets.md)                                                                                                                                                                                                                                                                                                                                              |
| Build a screen, or compare it with its drawing                  | `design/` (a local copy, not part of the repo): `design/flow-NN.html` is chapter NN, `design/index.html` is the canvas. If it is missing, ask for the "Everglow Design" folder, keep it outside the repo and link it: `ln -s "<folder>" design`. Switching to an older branch deletes a real folder here. [Keep drawing numbers out of the code](mobile/docs/code-conventions.md#comments) |
| Look up how something works across packages                     | [`docs/`](docs/), and `docs/` inside each package                                                                                                                                                                                                                                                                                                                                          |
| Change the staff dashboard                                      | [admin conventions](admin/AGENTS.md) and [admin README](admin/README.md)                                                                                                                                                                                                                                                                                                                   |

## Open, review and merge

| When you…                                    | Read                                                                                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open more than one PR for an issue           | [Stacked PRs](.context/stacked-prs.md), before you create the branches                                                                                |
| Commit, or write a PR title or body          | [PR titles and bodies](.context/pr-description-generator.md)                                                                                          |
| Review a PR, or brief an agent to review one | [PR reviews](.context/pr-reviews.md)                                                                                                                  |
| Write the squash commit body                 | [Squash commit bodies](.context/commit-description-generator.md)                                                                                      |
| Merge a stack                                | [Merge a stack](.context/stacked-prs.md#merge-a-stack)                                                                                                |
| Revert a PR                                  | The revert rules in [PR titles and bodies](.context/pr-description-generator.md) and [Squash commit bodies](.context/commit-description-generator.md) |

## Always

- Every task has a Linear issue (`EV-N`), and every PR links one. One issue may have several PRs.
- Keep PRs small. Stack them when the change is large or has layers.
- Conventional Commits are for the PR title only.
- A PR that changes how the app or the website looks shows it.
- No coding-agent stamps on issues, PRs or commits.
- Ask a person before you merge, deploy or delete ([the full list](.context/agent-workflow.md#ask-a-person-first)).
- The repository is public: no secrets, no real people's details, no unfixed security holes.

## Cursor

- Project plugins in [`.cursor/settings.json`](.cursor/settings.json): **Linear** (issues) and **Auth0** (auth guidance). Authenticate each once so they work from chat.
- After an agent edits a file, [`.cursor/hooks/format.sh`](.cursor/hooks/format.sh) runs that package's Prettier (see [`.cursor/hooks.json`](.cursor/hooks.json)). Fail-open; does not replace a PR-time lint check.
