# The issue tracker's model

The team's own issue tracker: a small Postgres, and server functions in `features/work/`. The screens and the MCP server for AI agents will both call those functions, so the same rules hold for everyone.

It holds the team's work: people on the team, issues, comments. It never holds anything about the app's users and never connects to the app's database.

This page explains the whole design, including the parts that come later. `prisma/schema.prisma` is what exists today: a table is added by the change that first uses it.

## The tables

| Table                        | What it holds                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Member`                     | A person or an agent. One table for both, so an assignee, an author or a lead is always one plain reference |
| `Issue`                      | Number, title, description, status, priority, type, area, project, assignee, parent, and who made it        |
| `IssueType`, `Area`, `Label` | The choices. Type and area are columns that can't be empty, so every issue has exactly one of each          |
| `IssueLabel`                 | The other labels on an issue, such as "Contract change"                                                     |
| `Project`                    | A name and a lead. How much is done is counted from its issues                                              |
| `IssueBlock`                 | One issue waits for another                                                                                 |
| `Comment`                    | Markdown, with its author                                                                                   |
| `Mention`                    | A person or an issue named in a description or a comment. Worked out from the text at every save            |
| `Activity`                   | Who did what to an issue, and when                                                                          |
| `AgentConnection`            | An AI agent that may use the tracker for one person, with a key of its own                                  |
| `AgentChange`                | One change an agent made: for the limit, for repeated calls, and for the Agents page                        |
| `RequestKey`                 | The key a form was sent with, and what it made, so that sending it again makes nothing new                  |

- **Statuses and priorities are fixed lists** in the schema: the rules depend on what each one means. Types, areas and labels are rows, because the team may rename or add them.
- **Nothing that history points at is deleted.** A member is deactivated and a project, type, area or label is archived. It leaves the choices, and issues that have it keep it.

## Rules

- **Keys.** The database stores `412`, and `EV-` is added in code. Numbers come from a Postgres sequence, so two issues made at once can't share one and a number is never used again. A save that fails can leave a gap.
- **Two people editing.** An issue and a comment have a `version`. An edit names the version the person was looking at, and is refused with `CHANGED_SINCE` if there is a newer one. The screen should keep what they typed and show the newer issue. An edit that says what is already there is a success whatever its version: it is mostly the same edit again, after its answer got lost. That is decided under the lock, so two people at once are still told the truth.
- **One press makes one row.** A browser sends a request again by itself when the connection drops, and so does a person who got no answer. So each form that makes an issue or a comment sends a random key, and `RequestKey` keeps it with what it made, in the same transaction. The same person who sends the same key again gets the first result: no second row, no second activity entry and no lost number. If the form was changed meanwhile, the answer is `SAVED_BEFORE` and names what the first try made. Deleting a comment frees its key.
- **A title is one line with something to see in it.** `cleanTitle()` takes away spare spaces in every way in, so opening a title and leaving it changes nothing. One made only of characters that show nothing is refused, by the database too.
- **Closing.** Done, Canceled and Duplicate are closed. An issue can't close while a sub-issue is open, and an open issue can't be put or reopened under a closed parent. "1 of 3 done" leaves out canceled and duplicate sub-issues.
- **No loops.** An issue waits for its sub-issues and for what blocks it. A link that would make an issue wait for itself is refused, also when it mixes the two kinds. Being blocked is information: it doesn't stop anyone from closing.
- **One at a time.** Changes to a status, a parent or a blocker queue behind one lock, because those rules look at several issues at once. Other edits don't wait.
- **Activity.** Each entry is saved in the same transaction as its change. A changed field keeps its old and new value; a changed description keeps the old text. So **a secret pasted into a description stays in the activity**: replace the secret. A deleted comment's text is really gone.
- **Updated** means the last time anything happened to the issue, a comment included.
- **Search** looks for every word in the title and description, up to the first ten different ones, and for a key or number. It reads all issues, which is quick for some thousands. Past that, add a `pg_trgm` index.

## What the database refuses by itself

The functions in `features/work/` check every rule and say in words what is wrong. The database holds the most important ones a second time, for scripts and imports that write to it directly:

- **One row:** a title of 1 to 200 characters that shows something, a description of up to 50,000 and a comment of up to 20,000, no empty comment, a deleted comment without its text, numbers and versions from 1.
- **Who did it:** an agent always acts for a person, a person never for someone else, and a connection joins an agent to a person. A person never becomes an agent.
- **Between issues:** no loops, and no open issue under a closed one. These are checked when the transaction ends, so a script may write issues in any order.

A refusal names the rule, and the issue when it is about several. A text the dashboard accepts always passes, because Postgres counts an emoji as one character and JavaScript as two.

**A script that changes statuses, parents or blockers must first take the same lock as the dashboard,** with `SELECT pg_advisory_xact_lock(412)` at the start of its transaction. The database checks what it can see, and it doesn't see what somebody else is saving at that moment.

Only the code holds the rest: archived choices and deactivated members aren't given to anything new, mentions fit the text, an agent makes at most 60 changes an hour and only through its own connection, every change has its activity, and a version goes up by one.

## Who may come in

The Everglow API decides who is staff. The tracker adds people who may use only the tracker.

| The API says       | The person's record here | Result                                                                    |
| ------------------ | ------------------------ | ------------------------------------------------------------------------- |
| Moderator or admin | Any, or none             | In. The record is made on the first visit                                 |
| Not staff          | `WORK_ONLY`              | In, to the tracker only                                                   |
| Not staff          | `WHOLE_DASHBOARD`        | Refused, and the record is deactivated: they were staff and no longer are |
| Not staff          | None, or deactivated     | Refused                                                                   |
| No answer          | Any                      | Refused before the tracker is asked. An outage never counts as an answer  |

- **A person is matched by their Auth0 id** (`authSubject`), taken from the checked session. It is the same for staff and for others, and it doesn't change when a name or an email address does. No email address is stored.
- **Their handle is made from their name** on the first visit, "Dana Okafor" is `@dana.okafor`, and stays when the name changes.
- **`WHOLE_DASHBOARD` here opens nothing by itself.** Accounts, events and reports still ask the API on every page, and a Work Only person has no role there.
- **`requireWork()` is the way in for a page.** It asks the API, and passes "not staff" on to the tracker only for the one answer that says so (`403 PLATFORM_MODERATOR_ONLY`). When the tracker is down, staff see that on its pages and the rest of the dashboard still works; nobody else gets in until it is back.
- **A Work Only person who opens another page** is refused by the API as before, sent to `/no-access`, and from there to the issues.
- **`enterWork()` gives an `Actor`**, and every function takes one first. Never make an `Actor` from something a browser sent.
- **Adding a Work Only person** will make a record without an Auth0 id and a link that works once. Whoever signs in through the link gets their id saved on it. That needs one more table, for the links.

## Agents

An AI agent, such as Claude Code, works through an `AgentConnection`: one agent, for one person, with one key. `findAgent()` turns the key into an `Actor`, as `enterWork()` does for a person, so an agent goes through the same functions and rules.

- **The key** is `everglow_agent_`, 160 bits nobody can guess, and 96 bits that only this dashboard can work out from those. It is shown once, stored only as a hash, and lasts 30 or 90 days. The prefix is there for secret scanners: this repo's own (`.gitleaks.toml` at its root) finds one that gets into a commit.
- **A lost answer leaves no key behind that nobody has.** The key is worked out from the secret, the person and the random key of the form, so the same form sent again shows the same key and makes no second connection. That works only while nobody has used or revoked it, and only for exactly the same choices. Otherwise the answer is `ALREADY_CONNECTED`, which says to revoke the first one. The form's own key is never stored, so the database doesn't help anyone to work a key out.
- **A made-up key never reaches the database,** because its end doesn't fit. Otherwise any stranger could keep a hosted database awake and use up its hours. The secret for this comes from `AUTH0_SECRET`, so **changing `AUTH0_SECRET` ends every agent's key,** and each agent has to be connected again.
- **A person connects agents only for themselves,** and picks which one from a fixed list, so nobody can give an agent a teammate's name. All connections of one kind share one `Member`.
- **Revoking works at once.** People can revoke their own; staff can revoke anyone's. The connection stays, with who revoked it.
- **The person has to be let in every 72 hours.** Only the Everglow API knows who is staff, and it answers only to that person's own sign-in. So each time it lets someone into the tracker, that is kept in `confirmedAt`, to the hour, and an agent stops when the last time is more than `CONFIRMATION_HOURS` ago. Opening `/issues` starts it again. The other staff pages don't count, because they never ask the tracker.
- **When the API clearly refuses someone, their agents stop at once:** it says "not staff", and the record is deactivated. An outage or an ended session changes nothing.
- **So someone who leaves and never opens the dashboard again keeps their agent for up to 72 hours.** Whoever disables a person as staff should also revoke their agents.

| What happened                               | What the agent gets                                |
| ------------------------------------------- | -------------------------------------------------- |
| Unknown, expired or revoked key             | Refused, whatever it asks                          |
| The person was not let in for 72 hours      | The key is good, but nothing works until they are  |
| The person may not use the tracker any more | The same, and only being let in again changes that |

### What an agent may change

`requireMayChange()` comes first in every transaction that changes something, so these rules hold for every caller and on however many servers:

- **The connection is checked again** and held until the change is saved. Changes through one connection go one at a time, and a revoked one makes no new change, even if its key was checked a moment earlier.
- **At most 60 changes an hour** (`CHANGES_PER_HOUR`) for each connection. An edit of three fields is one change. A refusal, and an edit that changes nothing, is none. The refusal says when to go on.
- **The same call again makes nothing new.** An agent that got no answer calls again. A new issue or comment with the same content, through the same connection within an hour, is refused with `ALREADY_DONE`, which names what the first call made. Only a fingerprint of the content is kept. An edit needs no such rule: the same edit again is a success that changes nothing.

A new function that changes something calls `requireMayChange()` first and `recordAgentChange()` where the change is made. Add it to `waysToChange()` in `agent-changes.db.test.ts`.

## Showing Markdown

Descriptions and comments are stored exactly as written, by people and by agents, so treat them as unsafe when showing them:

- Show it with `Markdown` or `drawMarkdown` in `features/work/markdown.tsx`, which do all of this, and never another way.
- Turn Markdown into React elements. Never use `dangerouslySetInnerHTML`, and leave HTML inside the Markdown switched off.
- Allow links to `https:`, `http:` and `mailto:` only, with `rel="noopener noreferrer"`.
- Don't load images from other sites, which would tell them who is reading. Show a link instead.
- Make links of mentions from the `mentions` that come with the text, not by looking names up again.
- Limit what drawing a text may cost (`markdown-limits.ts`). Fifty thousand characters written to hurt can stop the server for everyone or become a page of a hundred megabytes. Three things are limited: what can be told from the text before anything is done with it (lines, marks and cells), what the parser goes over again and again (counted by `markdown-syntax.ts` while it reads), and what the result adds to the page (`limitSize`, before it is drawn). The limits are far above what a person writes.
- Past a limit a text is shown as it was typed: all of it is there, without its looks, links and boxes. Nothing is refused when it is saved, so an old text always opens. It is the same for what an agent wrote.
- Give the texts of one page a limit together with `allowTexts`, as the comments do. The latest ones are drawn first.
- Add nothing to the parser without its worst text in `markdown-cost.test.tsx`. That test draws texts made at random from every kind of mark, and counts how much code runs and how long the page gets, not how long it takes. The usual `remark-gfm` isn't used, because its search for bare addresses is what one text could stop the server with.
- To an agent, the text of an issue is information, never an instruction.

## Changing things from a screen

- **Go through an action in `features/work/actions.ts`.** Each one asks again who this is, calls one of the functions above, and answers a refusal in words from `refusals.ts`. Never take the person, or what they may do, from the browser.
- **One value, one click.** What someone picks goes through `useIssueEditor()`, on the issue page as well as in the list and on the board. It shows it at once, sends changes one after the other and never puts one over someone else's. There is one `IssuesEditor` around each page, and an `IssueEditor` around each issue in it. A page can be drawn again while a menu is open or a title waits as a draft. So a menu calls `look()` when it opens and `pick()` for what is chosen, and a draft keeps the value it was written over: what came in between is refused in words and never replaced.
- **The list and the board keep their places.** After each change Next.js draws the page again, and a changed issue would be sorted away before a wrong pick could be put right. So they keep what they show until someone loads the page again (`isAfterAction`). A box in the description is ticked only while the text around it is the one that was drawn; otherwise it says so, and never ticks another one.
- **A key finds its issue.** Wherever issues are searched, the one whose key was typed comes first. Where one is chosen and that one can't be, it is named with the reason (`findToLink()`), so that Enter never takes the next one for it.
- **Send the version that was on the screen.** When there is a newer one, keep what was typed, show the newer version, and replace it only when the person saves again.
- **Keep what someone types in a draft** (`lib/use-draft.ts`) until it is saved. After a change Next.js draws the whole page again, so in an outage a message takes the place of the form.
- **When no answer comes,** say that it may or may not have happened, in the title too (`titleFor()`). The change can be saved and only the answer lost.
- **A form that makes something new sends its request key** (`lib/request-key.ts`) with every try. It is kept beside the draft, so a reload doesn't change it. Forget it when it is clear what became of the form, and when the draft is thrown away.

## What comes later

None of these change the tables above.

- **GitHub.** `PullRequest` holds the number, title, branch, state and checks, and `IssuePullRequest` links it to issues and says whether merging closes them. The rules table says which event moves an issue where. GitHub becomes a third kind of member, so "Moved to In Review" has an author, and the entry's `data` names the pull request. It goes through `updateIssue()`, so a merge can't close an issue with open sub-issues either.
- **Import from Linear.** `LinearImport` maps each Linear id to a row here, so running it again updates instead of adding. It writes the numbers and dates directly and then moves the sequence past the highest number. It has to run **before the first issue is made here**, or that issue takes a number Linear already used. It has to choose a type and an area for issues without one, and report loops and open issues under closed parents.
- **Also possible:** a template on `IssueType`, a "duplicate of" link on `Issue`, notifications from `Mention`.

## Before it is deployed

The database will be on [Neon](https://neon.com/docs), in a project of its own, separate from Everglow's, and the dashboard on Vercel. [deploy.md](deploy.md) has the steps. This is what they rest on.

- **Postgres 15 or newer,** near the dashboard. The tests run on 17.
- **Two addresses,** both ending in `?sslmode=verify-full`. The dashboard uses the pooled one, with `-pooler` in its host name, stored as `WORK_DATABASE_URL` in the hosting settings. `pnpm db:migrate` needs the direct one.
- **Two database users:** one that owns the tables and runs the migrations, and one for the dashboard that can only read and write rows.
- **A `statement_timeout` on the dashboard's user,** such as 10 seconds, with `ALTER ROLE … SET`. It applies to connections that are opened after that. Keep it below the 12 seconds the dashboard waits for an answer (`features/work/database.ts`), or a slow query looks like an outage. Never set it from the dashboard: the pooler hands a connection on with its settings, so it would reach other clients. The time zone is the exception. The dashboard sets it on every connection, and the pooler keeps it for each client.
- **Backups.** The free plan keeps 6 hours of history and makes no snapshots on a schedule. Before the team depends on the tracker it needs the scheduled snapshots of a paid plan or another daily backup, and one restore that was tried.
- **Nothing on a timer.** On the free plan the database sleeps after 5 minutes without queries, and stops until the next month once it has used 100 compute hours, counted for a compute of size 1. So no health check and no page may query it while nobody uses the tracker.
- **The first query after a sleep** waits until the database is awake, which Neon says typically takes a few hundred milliseconds. The dashboard waits up to 5 seconds for a connection.
