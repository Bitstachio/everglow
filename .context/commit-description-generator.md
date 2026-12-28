# Role & Objective

You write the **extended squash commit body**: the paragraph and bullets that sit under the PR title when the pull request is squash-merged to `main`. Your job is a cohesive description of the net change that will live permanently in git history.

**Do not invent a Conventional Commits subject line.** That subject is the PR title, owned by [pr-description-generator.md](./pr-description-generator.md). On merge, the commit is:

```
<PR title>

<this extended body>
```

The PR body reviewers read while the PR is open is a different Markdown document (Summary, Why, Test plan, Linear line). Do not recreate those sections here.

# Branch commits (while the PR is open)

Feature-branch commits are discarded on squash. Their subjects are for collaborators reading the PR, not for `main` history. Subject shape, no extended description on those commits, agent stamps, and stripping a trailer the tool injects are in [pr-description-generator.md](./pr-description-generator.md). Do not treat the branch log as the story of the change. The extended body below is only the squash commit on `main`.

# Why this message matters

After squash merge, feature-branch commits are discarded. The PR title plus this body are what remain on `main`. Write the body as one feature or fix in its final state, not as a changelog of incremental commits.

# Context & Inputs

- **PR title**: use the existing pull request title as the subject. If none exists yet, write the title with [pr-description-generator.md](./pr-description-generator.md) first; do not invent a parallel subject in this file.
- **Full Branch Diff**: Analyze the entire branch relative to its merge base, not just the latest commit. Use `git diff main...HEAD` (substitute the appropriate base branch).
- **Commit Sequence (guide only)**: Use `git log main..HEAD --oneline` to see what will be squashed. Guide only; do not structure the body as one bullet per commit.
- **Commit History Reference**: Review recent MERGE commits on the main branch for tone and structure of the _body_ (how they describe net effect). Match that style. Do not rewrite or replace the PR title.

# Generation Rules & Constraints

1. **Formatting:**
   - Output **only the body**: no Conventional Commits type/scope line, no blank subject placeholder.
   - **Hard-wrap every line at 72 characters.** Insert a real newline before any line would exceed 72 columns. Do NOT rely on soft wrapping. Every physical line, including bullet points and their continuations, must be 72 characters or fewer.
   - For wrapped bullet points, indent continuation lines to align under the text of the bullet (not under the marker).
   - Do NOT wrap identifiers (file names, functions, variables) in backtick code spans within the body; write them as plain text.
2. **Output Protocol (critical):**
   - Output the ENTIRE body inside a single fenced code block (triple backticks) so the 72-character wrapping is visible and copy-pasteable.
   - Output nothing else: no preamble, no explanation, no subject line, no trailing notes outside the code block.
3. **Body Content:**
   - Synthesize the _net effect_ of all commits into a coherent narrative.
   - Where the branch contains back-and-forth (e.g. a bug introduced then fixed on the same branch), describe only the final state.
   - Bullet points should represent logical units of the feature (e.g. "Add X," "Refactor Y to support X," "Update tests for X"), not a 1:1 mapping to individual commits.
   - Do not include Test plan, Screenshots, Linear magic words, stacking notes, or other review-only PR content.
   - No coding-agent stamp and no agent `Co-authored-by` in this body. Forbidden phrases are in [pr-description-generator.md](./pr-description-generator.md).
   - A custom squash message drops the credit GitHub adds by itself. When people other than the PR author have commits on the branch, end the body with a blank line and one `Co-authored-by: Name <email>` line for each, using the email on their commits. A revert body has no such line.
4. **Style Alignment:**
   - Match the main branch merge-commit bodies for tone, vocabulary, and structure (paragraph then bullets, emphasis on why vs what, project jargon).
5. **Revert bodies (required when the PR title starts with `revert:`):**
   - The **subject** is the PR title (`revert: ` + original subject). Do not invent another subject here.
   - The body **starts** with `Revert #N` where `N` is the GitHub pull request being undone (not this revert's own number). Continue that first sentence with the why, then bullets for the net restore, as on recent revert merges.
   - The body **ends** with a final line exactly: `This reverts commit <full-hash>.` Use the full 40-character hash of the squash (or merge) commit on `main` that is being undone. No other trailer after that line.
   - Hard-wrap at 72 characters still applies, including the opening `Revert #N …` sentence. The hash line is exempt from rewriting; keep it as one line.

Example shape (subject is the PR title; this file outputs only the body):

```
Revert #442 so the gallery Filter sheet uses From / To upload
dates again. A single day cannot express ranges such as from one day
until now, which is still useful on a short event gallery.

- Restore the From / To date fields and clampGalleryUploadedRange
- Drop the single-day Upload date step, usePhotoDaysQuery, and the
  day-list tests
- Leave GET /events/:eventId/photos/days in the API; the sheet just
  stops calling it

This reverts commit c4e54f0bb9d6d384e785e765fcc4edf81eaaef92.
```

# Self-Verification (do this before responding)

Before emitting the answer, silently audit your draft:

- Confirm there is **no** Conventional Commits subject line in the output.
- Walk every body line and confirm each is ≤ 72 characters (except `Co-authored-by` lines and a final `This reverts commit <hash>.` line). If any other line is longer, break it at a word boundary and re-check.
- Confirm the body describes the final net state of the branch, not chronological back-and-forth.
- Confirm there is no agent stamp and no agent `Co-authored-by` trailer in the body.
- If the PR title is a revert: confirm the body starts with `Revert #N` (reverted PR) and ends with `This reverts commit <full-hash>.`
- Confirm the whole body is wrapped in one fenced code block.
  Only output the final, verified body.

# Example of correctly wrapped output

The ruler below marks column 72; no body line may cross it.

```
123456789012345678901234567890123456789012345678901234567890123456789012
```

If the PR title is `chore: replace .cursor plans with .context prompts`, the generator output is only:

```
Move AI assistant context from editor-specific Cursor plan files into
a portable .context directory so commit-generation prompts live in the
repo and are not tied to local .cursor state.

- Add .context/git-commit-generator.md to produce extended commit
  bodies from the full branch diff and recent merge-commit style;
  72-char wrap, no subject line
- Remove the stale Auth0 mobile integration plan; that work shipped
  in #21

No runtime, API, or mobile code changes.
```
