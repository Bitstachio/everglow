# Review a pull request

For agents that review a PR, and for people who brief one. The author of a change never reviews it, and that includes the agent that wrote it. The owner is the person who decides whether the PR merges.

# How to review

1. Read the PR body, the whole diff, and the code around it on today's `main`.
2. Name the one fact that makes the change safe, for example "every caller that queues a notification also sends it". Test that fact by running code.
3. Try to break it: other inputs, two requests at once, a failure halfway, an older version of the app.
4. Check that no test got weaker, and that a new test fails without the change.
5. For a mobile change, also use the [mobile checklist](../mobile/docs/code-review-checklist.md).

# What counts as a finding

A finding needs a run that shows it: the command, what came out, and what should have come out. Leave out style, and risks you could not show. "Nothing found" is a good result.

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
