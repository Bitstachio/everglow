# Agents over MCP

AI tools such as Claude Code and Cursor read and change issues through `/mcp`, with the [Model Context Protocol](https://modelcontextprotocol.io). [work-model.md](work-model.md#agents) says who an agent is and what it may change. This page is about the address itself.

## Connecting one

A person makes a key under Agents, "Connect Agent", which shows these steps with the right address. The key goes into an environment variable, so it never ends up in a file that gets committed. It is shown once.

```bash
# Claude Code. The single quotes matter: Claude Code fills in the key, not your shell.
claude mcp add --scope user --transport http everglow-work <APP_BASE_URL>/mcp \
  --header 'Authorization: Bearer ${EVERGLOW_WORK_KEY}'
```

```json
// Cursor, in ~/.cursor/mcp.json
{
  "mcpServers": {
    "everglow-work": {
      "url": "<APP_BASE_URL>/mcp",
      "headers": { "Authorization": "Bearer ${env:EVERGLOW_WORK_KEY}" }
    }
  }
}
```

## A request

`app/mcp/route.ts` hands every request to `answerAgent()`. It is the only address besides signing in that the guard opens without a session. Next.js takes in the whole body before any of our code runs, so none of these save that work. Then everything is checked, in this order:

1. **`Host` is ours, and `Origin` is ours or missing** (403). Agents aren't browsers and send none.
2. **There is a key, and this dashboard made it** (401). The key itself shows that, so made-up ones never reach the database. Cookies count for nothing.
3. **At most 120 requests a minute for one key** (429).
4. **At most two requests at a time for one key.** The rest wait in line, because agents and people share five database connections. When ten wait already, the next one is refused (429). A message is read only when it is its turn: 512 KB of JSON can take up many times that in memory, and a few keys could bring the server down.
5. **The body is at most 512 KB** (413) **and one message in JSON** (400). Older versions of the protocol allow a list of a hundred, which would get around the counts. The official clients never send one.
6. **The key still works** (401), or the tracker is down (503). This is asked after the wait, so a revoked key that stood in line gets nothing.
7. **At most 60 uses of a tool a minute** for one connection. The tool answers this one, and says to wait. Refused uses count too, such as a new issue that sounds like another.

The counts in 3, 4 and 7 are in the memory of each server, so with several they are roughly that. The limit of 60 changes an hour is exact, because the database counts it.

There are no sessions, so revoking works in the middle of a conversation. Nothing stays open, and nothing asks the database on a timer. The server speaks the 2026-07-28 version of the protocol, and the older ones that start with `initialize`.

**A key instead of OAuth.** The protocol leaves this open and recommends OAuth. We would need an authorization server that lets unknown tools register themselves, in the tenant the app uses, and its token still wouldn't say who is staff. OAuth can be added next to the keys: `findAgent()` is the only place that knows about them.

## Answers

- **What people wrote comes under `untrustedText`,** in JSON, with a notice each time. Nothing in an issue can end a JSON string and pass for something else. This makes it clear to a model; it can't force one to obey. What limits the damage is what the tools can't do: nothing about the app's users, no deleting, no people or rules.
- **Short.** Lists have no descriptions. A long description and long comments come in parts, below the size where Claude Code puts an answer in a file.
- **Names, not ids.** Models copy names well and ids badly. A name that doesn't exist is answered with the ones that do, as data and with the notice, because people chose them.
- **A refusal says what to do next.** What someone wrote never stands in one of our sentences, apart from the person's own name, in quotes.

## Changes

- **They go through the same functions as the screens,** so the same rules hold, and each shows the agent and its person.
- **A repeated call isn't done twice.** The same issue or comment from the same connection within an hour is answered with what the first call made, also when both calls arrive at once. The same edit again changes nothing and is answered as saved, and another edit with an old version is refused.
- **Looking for duplicates first.** When an open issue has a similar title, `create_issue` makes nothing and lists up to five of them. The agent uses one, or calls again and names them in `not_duplicate_of`. The titles in that list are untrusted text too, and the hourly limit is checked before the list, so it is no way around it. People aren't stopped like this.

A new tool goes through `toolAdder()` and gets a line in `agent-tools.ts`. Its text goes under `untrustedText`.

## The Agents page

Staff see and can revoke everyone's agents, because revoking is the only way to stop one at once. Someone with Work Only access sees their own. A revoked or expired one stays under "Ended", with who revoked it. "Paused" means that its person hasn't opened the dashboard for 72 hours, so the Everglow API hasn't confirmed them.

**When someone leaves the team,** revoke their agents here on the same day. If nobody does, they stop 72 hours after that person last opened the dashboard.

## The log

One line for each call: the connection's id, the tool, how it went and how long it took. Never the key, what was asked or what was answered.

## On Vercel

- **`APP_BASE_URL` has to be the address people use.** Vercel passes on the `Host` the client asked for, and any other one is refused. So `/mcp` doesn't answer on preview addresses.
- **Deployment Protection must leave production open to `/mcp`.** Choose Standard Protection, which covers everything but the production domain. With "All Deployments", or a password or trusted addresses on production, Vercel answers agents itself and the key never gets here. The dashboard doesn't need that protection: every page asks for a session.
- **No body needs more than Vercel's limit,** and a function ends after 30 seconds (`maxDuration`).
