# How to work on a task

Read this before you change anything. The goal is results people can trust with less checking by hand. [AGENTS.md](../AGENTS.md) lists the guide for each topic.

# Before you start

- Say what "done" means as something that can pass or fail, and how you will show it.
- Search for what already exists: a shared control, a helper, a doc, an open PR on the same topic.
- For data that changes over time (plans, limits, prices, terms), propose the long-term design first and get a yes before you build it. Ask whether old records must keep their old terms. If they must, use a versioned table with a foreign key, not constants or copied columns.
- Work in your own git worktree when someone else, a person or an agent, may be using the checkout. Never discard changes you did not make.

# While you work

- Make the smallest change that solves the problem. Leave unrelated cleanup for its own PR.
- When two fixes for the same problem have failed, stop. Write down what both assumed, and test that before you try a third.
- When the same mistake happens a second time, stop it with the first of these that works: the structure of the code, a type, a lint rule, a test, a doc. Show that the check fails on the old mistake. Then add or update its row in [Repeat mistakes](./repeat-mistakes.md).
- On long work, keep a short log outside the repo: each decision, why, and the proof.

# Fixing a bug

1. Reproduce it first.
2. Find the first place that goes wrong and fix it there, not where the error shows up.
3. Add a test that fails without the fix, and run it both ways.
4. Look for the same fault elsewhere.

Every bug you find gets fixed, including one you notice on the way: in its own PR, after the task you are on. If you can't fix it now, [file it](./linear-issue-generator.md) and tell the requester. If the right behavior is a product decision, ask instead of guessing.

# Before you say it is done

- Run the real thing: the test, the route, the screen. "It compiles" is not proof.
- Say what you ran and what came out. Say plainly what you could not check.

# Ask a person first

Get a clear yes, for that exact action, before you:

- merge a PR
- force-push a branch someone else works on (`gh stack sync` and `gh stack rebase` also rewrite branches)
- run `terraform apply`, deploy, or run a migration against a shared database
- delete data, or files in the shared bucket

# This repo is public

Never put a secret, a real person's details, or an unfixed security hole in code, commits, PRs or comments. Report a security hole privately to the requester first. Linear is private to the team, so its issue can go there, but the PR that fixes it links the issue without describing how to abuse the hole.
