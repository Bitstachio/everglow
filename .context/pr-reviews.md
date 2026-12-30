# Review a pull request

For agents that review a PR, and for people who brief one. The author of a change never reviews it, and that includes the agent that wrote it. The owner is the person who decides whether the PR merges.

# How to review

1. Read the PR body, the whole diff, and the code around it on today's `main`.
2. Name the one fact that makes the change safe, for example "every caller that queues a notification also sends it". Test that fact by running code.
3. Try to break it: other inputs, two requests at once, a failure halfway, an older version of the app.
4. [Check the tests](#check-the-tests).
5. For a mobile change, also use the [mobile checklist](../mobile/docs/code-review-checklist.md).

# Check the tests

Whoever wrote the change usually wrote its tests, so a green run only shows that the two agree. Compare the tests with the linked issue and with what the PR says it does. On a stack, ask only for tests of what this layer changes.

- **Missing:** no test fails when a new behavior or branch is taken out. Look for who is refused as well as who is allowed, bad input as well as good, and cleanup.
- **Invalid:** the test passes for another reason. It checks a value it stubbed itself, mocks the code it is about, or gets the expected value from the same formula as the code. A mock can also repeat a wrong belief about a library: check it in the installed version.
- **Weak:** it checks too little, such as only the status where `expectApiError` can check the code, or only `toBeDefined`. An existing test that got weaker counts too.

Leave an `it.failing` test alone unless the PR says it fixes that bug: it marks a known one.

To show one, break the behavior and run the tests: they still pass. [Testing](../api/docs/testing.md#choosing-a-layer) says which layer an API test belongs in. The repository is public and Linear is not, so don't quote an issue in the comment.

# What counts as a finding

A finding needs a run that shows it: the command, what came out, and what should have come out. Leave out style, and risks you could not show. "Nothing found" is a good result.

If a finding matches a row in [Repeat mistakes](./repeat-mistakes.md), name the row in your comment, with this PR's number. If it isn't there but happened in an earlier PR too, name that PR and ask for a check. The author adds the check and updates the table in the fix.

# The review comment

Post one comment, at most 150 words, that starts with one of these lines:

- `**Automated review: good to merge**`
- `**Automated review: needs a fix**`
- `**Automated review: needs the owner**`

Under it, list what you checked, what you tried to break, and what you found with `file:line`. End with the line that this prints. It names the version you reviewed and its base, so run it when you start:

```sh
gh pr view <number> --json headRefOid,baseRefOid -q '"Reviewed commit: \(.headRefOid) on \(.baseRefOid)"'
```

The `Review` status on the PR reads the first line and this one ([review-check.mjs](../.github/scripts/review-check.mjs)). It passes when the current version was reviewed here, or approved on GitHub by someone other than the author. An approval ends when the PR gets another base.

If the last review says `needs a fix` and the author disagrees, the author posts one comment that starts with `**Review rejected**`, gives the reason, and ends with the commit line this prints:

```sh
gh pr view <number> --json headRefOid -q '"Rejected commit: \(.headRefOid)"'
```

That clears `Review` for the current version. A later `needs a fix` review, or a new change, needs another look.

If the last review says `needs a fix` and the author has since changed the PR, the author posts one comment that starts with `**Review resolved**`, says what changed, and ends with the commit line this prints:

```sh
gh pr view <number> --json headRefOid -q '"Resolved commit: \(.headRefOid)"'
```

That clears `Review` for the current version. Resolving the same version the review asked to fix does not. A later `needs a fix` review, or a new change, needs another look.

Use `needs the owner` when the change touches any of these, even if you found nothing:

- what people see in the app or on the website
- the database, or deleting people's data
- sign-in, permissions, limits or plans
- infrastructure, deploys or releases

Do not describe a security hole in the comment. Write `needs the owner` and report it privately.

# After the review

- A reviewing agent does not push to the branch, approve or merge. A person may approve on GitHub instead of writing the comment.
- A new change needs a new look. An update from `main` or a rebase needs one only if it had conflicts.
- To merge a stack, see [stacked-prs.md](./stacked-prs.md#merge-a-stack).
