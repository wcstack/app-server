# The names that 1.0 freezes

[日本語](names.ja.md)

From 1.0 on, a name that is here keeps its meaning until the next major. There may be more of them. What is not here may change at any time: the words of an error, the files in `dist/`, the addresses under `/wcs-client/`, the marks written into a page, the log. Until 1.0 a minor may change a name.

`__tests__/names.test.ts` compares the tags, their attributes and the exports with the code. A new name is written here, too.

## Files

| Name | What it is |
|---|---|
| `server.html` `index.html` `state.js` `access.js` | an app of one page |
| `app.js` `app.html` `pages/` `pages/404.html` `rooms/<kind>/` | an app with pages and rooms |
| `pages/[name]/` | one part of the address |
| `public/` `data/` | what is sent as it is; where is written to |

`state.js` and `access.js` have another name when `src` in `server.html` says so.

## The tags of server.html, and their attributes

| Tag | Attributes |
|---|---|
| `wcs-server-access` | `src` `sign-in` `unsaved` `instances` `rate` `user-rate` |
| `wcs-server-sqlite` | `path` `table` `key` `columns` `index` `poll` `room-column` `shared` |
| `wcs-server-postgres` | `url-env` `table` `key` `columns` `index` `room-column` `shared` |
| `wcs-server-session` | `path` `days` `max` `poll` |
| `wcs-server-session[url-env]` | `url-env` `table` `days` `max` |
| `wcs-server-file` | `path` `type` `max` `poll` `readonly` |
| `wcs-server-directory` | `path` `url` `accept` `max-files` `poll` |
| `wcs-server-uploads` | `path` `url` `accept` `max` `max-files` `max-total` `poll` |
| `wcs-server-uploads[bucket-env]` | `bucket-env` `url-env` `table` `url` `accept` `max` `max-files` `max-total` |
| `wcs-server-env` | `name` `type` `default` `public` |
| `wcs-server-schedule` | `every` `at` |
| `wcs-server-webhook` | `url` `token-env` `signed` `secret-env` `shape` |

What they bind: `rows`, `value`, `files`, `eventToken.fired`, `eventToken.received`.

## Pages

| Name | What it is |
|---|---|
| `<wcs-state src="/rooms/<kind>/state.js" room="…">` | shows a room. `room` is its name, or `{name}` |
| `connect="no"` | does not connect |
| `mount` `enable-ssr` | of `@wcstack/state` |
| `<button name="wcs-command" value="addCard(title)">` | a form that needs no script |
| `<slot></slot>` | where a page goes in `app.html` |
| `/wcs-client.js` | the page's script |

Of the values of `sync.state` only `drawn` is this package's. The others, and `sync.user`, `sync.error`, `sync.search` and the rest, belong to `$remote` of `@wcstack/state`; `sync.user.at` is added by this package.

## access.js and app.js

| Where | Names |
|---|---|
| access.js (of `@wcstack/sync`) | `mode` `authenticate` `room` `days` `shape` `write` `commands` `profile` |
| access.js (of this package) | `receive` `mcp` `routes` |
| `mcp` | `name` `about` `read` `commands` |
| app.js | `authenticate` `signIn` `routes` |
| What a function of `routes` is given | `(req, app)`, with `app.recheck()` |

What can be imported: `refuse`, and the types `AppAccess` `RoomAccess` `SiteAccess` `Route` `Data` `defineState`.

## Addresses

`/wcs-state` (the connection), `/wcs-health`, `/mcp`, `/rooms/<kind>/…`. Leave what begins with `/wcs-` to this package.

## The command, and the environment

`wcs-app-server new|dev|start|sql|worker`; `--like` of `new`.

`PORT` `HOST` `ORIGINS` `PG_CONNECTIONS` `RECHECK` `CAGE`, and `QUIET` at Cloudflare. The names that a cloud has settled (`AWS_…` and the like) are that cloud's.

## To decide before

- **Whether `url-env` becomes `database-env`.** `url` is an address of the site, and `url-env` the variable that says where the database is; `<wcs-server-uploads>` has both. `bucket-env`, `token-env` and `secret-env` all say what the variable is for.
- The units stay as they are, is the proposal: `every`, `poll`, `RECHECK` and `QUIET` in milliseconds, `days` in days, `rate` a second, `max` in bytes.
