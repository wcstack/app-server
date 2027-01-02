# Roadmap

[日本語](roadmap.ja.md)

The plan from 0.3.1 to 1.0, decided on 2027-01-02. For each version: what is made, when it is done, and how it is decided whether to go on. No dates are promised. Syntax is a proposal, and is settled in the version that makes it. What the server does today is in the [README](../README.md).

## What it is to be

**A server where a room of shared state is a unit of its own, beside the route.** A page names a room, and has its sync, its storage and its permissions.

It stands on two things.

1. **A page is a document with a URL of its own (an MPA).** Whether somebody may enter a room is decided by the server, before it draws. A client-side router is not the base: `<wcs-router>` does not draw a guarded route on the server, does not put `<wcs-head>` into `<head>`, and draws a layout again in the browser. It can still switch views within one page.
2. **A room is a module apart from the pages.** A room has one hub, whatever page its visitors come from.

In every version:

- Only the room's own `access.js` decides who enters it. That somebody could open a page is no reason to let them into a room: a room can be connected to without any page.
- What somebody sees is decided by the rooms they may enter. There will be no rule for reading single rows.
- What is forgotten or misspelt stops the start. With more pages and rooms, all of them are looked at when the server starts.
- Today's four files stay, as the short form of "one page, one room", and an app of 0.3 runs as it is.

## The form it is to have (proposal)

```
app.html                     the frame (0.6)
app.js                       authenticate, routes
rooms/board/                 state.js, server.html, access.js
rooms/me/                    the same
pages/index.html             /
pages/boards/[board]/        index.html, state.js (what only the screen has; 0.5)
public/
```

## Steps

### 0.3.2 Mend the ground (done)

- A SQLite table with a room column tells the others of the same room on the same connection what was saved. It does not today, so of two lists bound to one table one stays old ("What was tried", 1).
- `/wcs-client.js` as `start` serves it has no devtools and no diagnostics (`dev` keeps them).
- `/wcs-client.js` is sent compressed, made so beforehand, at an address that differs from version to version, so that it is not asked for again at each page.

**Done when:** the test that reproduces 1 passes, and a page of `start` gets about 64 KB of script (gzip), not 232 KB.

### 0.4 Pages apart from rooms (done)

- `pages/` and `rooms/`. What a path names (`[board]`) reaches `room()` and the drawing.
- **A page enters one room at most**, and its state is that room's `state.js`. A state of the page's own on top of a room's is two states on one page, and needs what 0.5 makes.
- One hub for each (kind of room, name). The address of the connection names the room too, and does not depend on the page's query.
- 404, redirects, all pages and rooms checked at the start. Two kinds of room that use one table without `shared` stop it.
- A limit on writes, for each connection and each user.
- The app as an MCP server for agents, experimental (`mcp` of access.js: reading and commands, who it is by a token. **Made before the rest of 0.4.**) Each kind of room says its own `mcp`, and the address names the room as the connection's does (`/mcp?kind=board&room=red`). Signing in by OAuth comes with the examples of signing in, in 1.0.
- The sign-in of `examples/board` becomes a signed cookie (as it was, it worked neither at Cloudflare nor on several servers).

**Done when:** `examples/board` is two pages, a list and one board, and one room opened from different pages is in sync, on Node.js and in `wrangler dev`. The three examples of 0.3 run unchanged.

### 0.5 Several rooms on a page (done, but for the check at the real Cloudflare)

The hardest step: wcstack has to change. **Its prototype begins beside 0.4.**

- wcstack: a page connects to several hubs, each at a place of its own (as many clients of `$remote` as there are rooms).
- wcstack: a room's `state.js` can be put at one place of a page as it is. A volume (`mount=`) refuses `$listKeys` today, and passes over `$remote` without a word. `$remoteCall` can say which room it is for.
- app-server: the values of each room (`state`, `run`, `rev`, the user) are gathered, and then drawn once. At Cloudflare the drawing moves from the Durable Object to the Worker before it.
- A state of the page's own (`pages/…/state.js`). The state of each room's connection.
- **Saved together or not at all:** the tables of one database that one change touches are saved in one transaction. This changes how the hub saves, so wcstack's changes are all here.
- The load of looking again: several connections of one person are asked about by one `authenticate`. `recheck()` at the sign-out is the main way, and the interval becomes longer.

**Done when:** notifications and a board are on one page, and when one is refused or cut off the other goes on. The browser takes over the page that the server drew without drawing it again. It runs on Node.js and deployed at Cloudflare.

**Here it is decided whether to go on.** If one of these cannot be had, this does not become a meta-framework, and stays an app server that syncs (0.3.2 and 0.4 are of use then, too).

1. It is done without changing wcstack's core (`core.min.js`), which has 6 bytes left.
2. A room's `state.js` is used by the room and by the page without being rewritten.
3. At Cloudflare a page with three rooms is drawn in at most twice the time of a page with one.

**What came of it (2027-01-02):** 1 holds: `core.min.js` is 20,473 bytes, as before. 2 holds (`/desk` of `examples/board`). 3, with rooms of 100 rows: 12.1 ms became 15.8 ms in `wrangler dev` (1.3 times), and 2.2 ms 3.5 ms on Node.js (1.6 times). **It has not been measured at the real Cloudflare yet.**

### 0.6 Whole as a document (done)

- Bindings in `<head>`. The server draws `<title>` and `<meta>` with what draws the rest today, and the page binds `<head>` through the binder.
- The layout in `app.html`.
- A `<form>` without JavaScript reaches `commands`, and is answered with 303. Its values are made from a shape, as all others are.
- bfcache: with today's `no-store` going back always loads the page anew. With `private, no-cache` it is kept, and connects again. In return, somebody who goes back after signing out may see the old screen for a moment. Which of the two a page behind a sign-in gets is decided here.
- No connection while a page is being prerendered. View Transitions and Speculation Rules are only described in a guide. Without them a navigation is an ordinary one, so they are not part of what is asked for.
- An example that keeps a draft (`sessionStorage`), which an MPA loses when the page is left.

**Done when:** reading and posting work with JavaScript off, and `curl` shows the title, OGP and 404.

**Decided (2027-01-02):** a page behind a sign-in stays `no-store`: that somebody sees the old screen after a sign-out is worse than loading it anew at each Back. Only a page that is nobody's became `private, no-cache`. A form is sent to its own page, with the command that its button names (`wcs-command`).

### 0.7 Send only what is needed (done)

- Each room is either connected, or only read when the page is asked for.
- A page gets the add-ons it uses (wcstack's split build).

**Done when:** a page that shares nothing gets neither a WebSocket nor the code that syncs.

**Decided (2027-01-02):** the page says `connect="no"` of a room that is not to connect; a room without it connects as before. Nobody has to choose the parts: the server reads them from what the states declare and from the markup. The small add-ons that any page may need are not split. A page without a connection went from 57 KB with Brotli to 34 KB, and one with a connection to 49 KB.

Pages fixed at build time, and a cache of what was drawn, were taken out. What differs from person to person could be given to the wrong one, and no app has asked for it yet.

### 1.0 Settled

- Examples of signing in (password, OAuth, a signed cookie; done: `examples/notes` and `examples/board`), a command that makes an app (done: `wcs-app-server new`), names that no longer change ([the list](names.md)).
- Run for real at those of AWS, Google Cloud and Azure that the guide names.
- A review of the boundary by somebody from outside.
- 1.0 of `@wc-bindable/remote` is out before it (decided 2026-12-31).

**Done when:** somebody who has read only the public documents can make an app like RealWorld (Conduit), and it works.

## And wcstack's versions

The three `@wcstack/*` are pinned to one version, so a step that needs wcstack waits for a minor of it. 0.3.2, 0.4 and 0.6 are expected to need app-server only. 0.5 needs one minor of wcstack.

## What it will not do

- Rules for reading single rows: people are kept apart by rooms.
- A boundary for each component as in React Server Components, a bundler of its own, an ORM: it would no longer be "declared, with no build".
- Stand on `<wcs-router>`.

## What was tried

On 2027-01-02, with app-server 0.3.1 and wcstack's main (9fb32da).

1. **Two hubs for one room are not in sync, under one condition.** Two apps in one process, with the same tag, SQLite with `room-column`. What one saved had not reached the other after 1.5 s (`poll` is 0.5 s). Written to on both sides, both said "saved" and kept different lists. A `shared` table, and tags that differ in any attribute (they have connections of their own), were in sync. It happens with today's four files too: when one table with `room-column` is bound to two lists.
2. **Several rooms on a page worked in a prototype.** Only `features/remote.ts` was changed: a client for each room, and the room's place put before its paths and taken off again. Sync both ways, edits of a row, a refusal by one room, one connection cut and made again all passed, and so did the tests `$remote` has. About 30 lines and 326 bytes of gzip, which makes 6,337 where the limit is 6,011. Not tried: a room as a volume, a browser, taking over a page the server drew, Cloudflare.
3. **The values of two hubs, gathered as JSON and drawn as one page,** work with today's `server-lite`. Not tried between a Worker and Durable Objects.
4. **`<head>`:** `server-lite` draws the bindings of `<title>` and `<meta>`; app-server gives it the `<body>` only. The browser's side binds the `<body>` only too, and bound `<head>` when the binder was given it. The core need not change.
5. **Going to another page costs little.** In a room of 500 rows it took 50 to 66 ms from the navigation to the connection (on one machine). The new connection was sent no changes, and the answer to `open` was about 200 characters.
6. **bfcache** (Chromium 159): not used with `no-store` and a WebSocket. With `private, no-cache` the page was kept, and connected again by itself.
7. **Saved together:** one change to two tables of one SQLite file is two transactions, and between them the file shows one without the other.
8. **Size:** `/wcs-client.js` is 233 KB (84 KB with gzip); without devtools and diagnostics 180 KB (64 KB).
9. **Browsers:** View Transitions between documents are in all the major ones since [Firefox 162](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/162) (2026-12-08). Prefetch by Speculation Rules came with Safari 27.3, and [WebKit turned it off on 2026-12-18](https://github.com/WebKit/WebKit/pull/85790) everywhere but in the Technology Preview. Today only Chromium can be counted on.
