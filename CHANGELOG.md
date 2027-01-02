# Changelog

`@wcstack/app-server` has its own version, apart from wcstack's. Until 1.0 a minor may change names.

## 0.9.0

- **`url-env` is called `database-env` now** (`<wcs-server-postgres>`, `<wcs-server-session>`, `<wcs-server-uploads>`): `url` is an address of the site, and this is where the database is. Write the new name in server.html; with the old one the server does not start, and says so. Nothing in the database changes.
- `docs/names.md`: the names that 1.0 freezes.

## 0.8.0

- **`npx @wcstack/app-server new tasks`** makes a new app: the four files of the README, its package.json and .gitignore. `--like todo|cart|notes|board` begins with one of the examples. A directory with something in it is left as it is.
- `examples/notes`: signing in with a password or with GitHub, with sessions that the server keeps. README, "Signing in".

## 0.7.0

- **A page that does not connect**: `<wcs-state src="/rooms/board/state.js" room="{board}" connect="no">`. It has what the room had when it was drawn, and no connection. Who may see it is decided as before. README, "A page that does not connect".
- **A page is sent the parts of the script it uses.** In `start` and at Cloudflare `/wcs-client.js` is split: 34 KB with Brotli where no room connects, 49 KB where one does (it was 57 KB for every page). `dev` still has one file, with what helps to write the app.
- `/wcs-client/` is an address of this package's own now: a file of `public/` under the same name as one of its parts is not sent.
- `examples/board`: `/boards/red/print`, a page for paper.

## 0.6.0

- **Bindings in `<head>`**: `<title data-wcs="textContent: heading">`, `<meta property="og:title" data-wcs="attr.content: heading">`. The server draws them, and the page goes on with them.
- **A common layout**: `app.html`, with a `<slot></slot>` where a page goes. A page of `pages/` without a `<body>` goes into it.
- **Forms that need no script**: `<button name="wcs-command" value="addCard(title)">` in a `<form method="post">` runs a command of access.js. The values are read as its `args` say, who may do it is decided as before, and the answer is 303 to the same page, or the page with the reason (422).
- A page that is nobody's (no room, or only rooms of `mode: "single"` with `authenticate: false`) is `private, no-cache` now, and Back finds it as it was. Pages for who is signed in stay `no-store`.
- A page that the browser draws ahead (`prerender`) connects when somebody looks at it.
- `examples/board` has a layout, its name in `<title>`, forms that need no script, and keeps what is half typed.

README, "The page as a document".

## 0.5.0

- **Several rooms on one page**: `<wcs-state mount="red" src="/rooms/board/state.js" room="red">`. Each has its own connection and its own `status`; one that is refused or cut off leaves the others as they are. A room's state.js is used as it is. README, "Several rooms on one page".
- **A state of the page alone**: `<wcs-state src="./state.js">`, a file beside its `index.html` in `pages/`.
- The server asks each room for its values and draws once. At Cloudflare the Worker draws, and no longer the Durable Object.
- **A change that touches several tables of one database is saved in one transaction** (SQLite, PostgreSQL, Cloudflare). Until now it was one after the other, and a process killed in between left the first only.
- **`RECHECK` is 30 seconds now, not 5** (at Cloudflare it stays 5). Call `app.recheck()` where somebody signs out or is taken off a room: it looks at every connection at once, as before.
- `authenticate` is called once for all connections of one browser when they are looked at again, and app.js's once for each page that is drawn. app.js's is no longer told the `room` in the address of its request.
- In an app with `pages/`, `./….js` in `<wcs-state src>` is the file beside the page. It was an address in `public/`: write that as `/….js`.
- `examples/board`: `/desk`, two boards and a memo on one page.
- wcstack 5.7.0, for the page and the server. `wcs-validate --strict` of `@wcstack/lint` 5.7 reads the `server.html` beside a page, and passes on an app like these.

## 0.4.0

- **Pages and rooms of their own: `pages/`, `rooms/` and app.js.** A page is a directory of `pages/` (`boards/[board]/index.html`), a kind of room one of `rooms/` with its own state.js, server.html and access.js, and a page says which room it shows: `<wcs-state src="/rooms/board/state.js" room="{board}">`. README, "More pages, more rooms". An app of four files runs as before.
- On Node.js, Deno, Bun and Cloudflare Workers. There each room of each kind is a Durable Object.
- `pages/404.html`, and 308 for an address with a `/` too many.
- **How fast a page may write has a limit now**: 50 messages a second for a connection, 200 for a user. What is faster waits. `rate` and `user-rate` of `<wcs-server-access>` change it.
- Two paths of server.html that are one place for some room are found also when one of them has `..` in it.
- Types: `SiteAccess` for app.js, `RoomAccess` for the access.js of a room.
- `examples/board` is two pages, and who is signed in is in a signed cookie (`SESSION_SECRET`): it runs at Cloudflare as it is.
- **The app as an MCP server, for agents (experimental)**: `mcp` in access.js names which shared paths an agent may read and which commands it may call, at `/mcp`. Who it is, where it may enter and what it may do is decided by the same `authenticate`, `room` and `allow` as for a page. With `rooms/` each kind of room has its own `mcp`, and the address names the room: `/mcp?kind=board&room=red`. README, "For agents (MCP)".
- `examples/board`: a command that adds a card, and agents with a token (`AGENT_TOKENS`).

## 0.3.2

- **One SQLite table with `room-column`, bound to two lists: what was saved in one now reaches the other.** The other one stayed as it was, until something else wrote to the table or the room was opened anew. (`shared` tables, and PostgreSQL, were right.)
- `/wcs-client.js` of `start` and `worker` is without the add-ons that only help to write an app (diagnostics, devtools): 180 KB, not 233. An error there is a number and the text it is about; `dev` says it at length.
- `/wcs-client.js` is sent compressed: 56 KB with Brotli, 64 KB with gzip. `start` asks for it in `index.html` with a mark of its content (`?v=…`), and a browser keeps that one until the version changes.
- The [roadmap](https://github.com/wcstack/app-server/blob/main/docs/roadmap.md) to 1.0.

## 0.3.1

- **`this` in state.js has types, and so have its paths in brackets** (`this["items.*.title"]`): `defineState` is exported as a type, and state.js writes the function itself, in one line, because it can import nothing. README, "Types".
- `AppAccess`: the `t` of `receive` has its type.

## 0.3.0

- **What a row is, is said once, in `access.shape`.** `columns=` of `<wcs-server-sqlite>` and `<wcs-server-postgres>` may be left out, or name only the columns that need more SQL: the others are made from the shape. An app that names all its columns has the same table as before.
- `Data<typeof access.shape>` is the type of what the pages share, for state.js. README, "Types".
- Where `columns=` lacked a field of the shape, the server did not start. Now that column is made (`dev`), or asked for (`start`).
- wcstack 5.6.0, for the page and the server. A value that is typed is sent once, as it is when the last write was answered, and not once for each key; `error` of `$remote.status` stays until a change at the same place is saved.

## 0.2.0

- **Node.js 25 and later**: the server starts there. Their permission model keeps a process from the network unless it is told otherwise. The alpha of Node.js 27 keeps it from the environment, too (`PORT`, `DATABASE_URL`, …): that is allowed as well.
- `<wcs-server-webhook signed="github" secret-env="…">` and `signed="stripe"`: from a service that signs what it sends. Fields that the shape does not name are left out of such a body. A webhook's body may have 1 MiB now, and 400 says what does not fit.
- A page works over plain HTTP too, on a LAN for instance: `/wcs-client.js` brings the `crypto.randomUUID` that a browser leaves out there. The server says at the start what plain HTTP means.
- `@wcstack/state`, `sync` and `server-lite` are pinned to the one version that is in `/wcs-client.js`: page and server always speak alike. It was `^5.5.0`, and would have taken 5.6 for the server only.
- README: only `/` is drawn, the size of `/wcs-client.js`, no limit on how often a page writes, the memory of `mode: "single"`, a schedule that was due while the server was down.

## 0.1.0

The first version, experimental. It needs wcstack 5.5 or later.

- An app from four files: `index.html`, `state.js`, `server.html`, `access.js`. `wcs-app-server dev`, `start`, `sql`.
- What is shared is kept in SQLite, PostgreSQL, a session, a file, or uploads (on the disk or in a bucket: Amazon S3, Google Cloud Storage, Azure Blob Storage). A directory, a variable, a clock and a webhook can be bound, too.
- Rooms, or a state for each visitor (`mode: "single"`).
- The serving process cannot make code from a string, start another process, or write outside `data/`.
- Node.js 22.13+, Deno 2, Bun 1.4, and Cloudflare Workers (`wcs-app-server worker`). No cloud has been tried yet.
