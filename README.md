# @wcstack/app-server

A whole web app from four files. The page is written with [wcstack](https://github.com/wcstack/wcstack)'s bindings, and so is the server's side:

```html
<!-- server.html: never sent to a browser -->
<wcs-state src="./state.js"></wcs-state>
<wcs-server-access src="./access.js"></wcs-server-access>

<wcs-server-sqlite path="./data/todo.db" table="todo"
  data-wcs="rows: items"></wcs-server-sqlite>
```

`items` of the state is now the table `todo`. A page that changes `items` changes the table, and every open page shows it.

> **Experimental.** Names may change until 1.0. What comes next: the [roadmap](https://github.com/wcstack/app-server/blob/main/docs/roadmap.md). 日本語: [README.ja.md](README.ja.md)

## The four files

| File | Who reads it | What it says |
|---|---|---|
| `index.html` | the server draws it, the browser continues it | the page, with `data-wcs` |
| `state.js` | both | the state; `$remote.paths` names what is shared |
| `server.html` | the server only | where each shared path is kept, and what else happens |
| `access.js` | the server only | who may enter, what may come in, who may change what |

`public/` beside them is what a browser may fetch as it is. Nothing else in the directory is sent: a request is looked up among the files of `public/`, `state.js` and `/wcs-client.js` (this package's script for the page) with its parts.

[`@wcstack/sync`](https://github.com/wcstack/wcstack/tree/main/packages/sync) does the sharing: it judges a change, saves it, and only then sends it to the others. Use that package alone when you have a server already. This one is for when you do not want to write one.

## Start

With Node.js 22.13 or later:

```bash
npx @wcstack/app-server new tasks
cd tasks && npm install
npm run dev                  # http://localhost:3000/
```

Open it in two windows: what one adds, the other shows. The tasks are in `data/tasks.db`. `--like notes` begins with one of the [examples](#examples) (`todo`, `cart`, `notes`, `board`).

The app is these four files:

```html
<!-- index.html -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Tasks</title>
  <script type="module" src="/wcs-client.js"></script>
</head>
<body>
<wcs-state src="./state.js" enable-ssr></wcs-state>
<form data-wcs="onsubmit#prevent: add">
  <input aria-label="New task" data-wcs="value: draft"> <button>Add</button>
</form>
<ul>
  <template data-wcs="for: items">
    <li><label><input type="checkbox" data-wcs="checked: .done"> {{ .title }}</label></li>
  </template>
</ul>
<p role="alert" data-wcs="textContent: sync.error"></p>
</body>
</html>
```

```js
// state.js
export default {
  $remote: { paths: ["items"], status: "sync" },
  $listKeys: { items: "id" },
  items: [],
  draft: "",
  sync: { state: "connecting", error: "" },
  add() {
    this.items = this.items.concat({ id: crypto.randomUUID(), title: this.draft, done: false });
    this.draft = "";
  },
};
```

```html
<!-- server.html -->
<wcs-state src="./state.js"></wcs-state>
<wcs-server-access src="./access.js"></wcs-server-access>
<wcs-server-sqlite path="./data/tasks.db" table="task"
  data-wcs="rows: items"></wcs-server-sqlite>
```

```js
// access.js
export default {
  authenticate: () => ({ user: { id: "guest" } }),   // everybody, without a sign-in
  room: false,                                       // one list for all
  shape: (t) => ({ items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 1000) }),
  write: { "items.*": true },
};
```

## More pages, more rooms

The four files are one page and one state. An app that has more of them puts each page into a directory of `pages/`, and each kind of room into a directory of `rooms/`:

```
app.js                       who a request is from, where to sign in, the app's own addresses
rooms/board/                 state.js  server.html  access.js
rooms/me/                    the same
pages/index.html             /
pages/boards/[board]/        index.html: /boards/red, /boards/blue, …
pages/desk/                  index.html  state.js (a state of the page alone; may be left out)
pages/404.html               for what is not there (may be left out)
app.html                     what all pages have around them (may be left out)
public/                      as before
```

A page says in its `<wcs-state>` which room it shows:

```html
<!-- pages/boards/[board]/index.html -->
<wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state>
```

```js
// app.js
export default {
  authenticate: async (req) => ({ user: { id: "ann" } }),      // for all rooms and pages
  signIn: "/sign-in.html",
  routes: { "/sign-in": async (req, app) => new Response("…") },
};
```

```js
// rooms/board/access.js: as the access.js above, without routes. `authenticate` is app.js's
export default {
  room: (user, params) => (mayEnter(user, params.get("room")) ? params.get("room") : null),
  shape: (t) => ({ … }),
  write: { … },
};
```

- **One room for each kind and name.** `/boards/red` and `/boards/red/print` show the same room, and what one of them changes the other shows.
- **Only the room's own `access.js` decides who enters it**, for the page (403) and for the connection. `params` has the `room` that the page, or whoever connects, asks for, and nothing else: what is after the `?` of the page does not reach it. The state has it in `sync.search`.
- A page with no room and no state of its own is sent as it is, to anybody. A kind with `mode: "single"` or `room: false` needs no `room=`; with `mode: "single"` each user has their own (`authenticate: false` in its access.js: each browser).
- `[board]` is one part of the address and a room's name (letters, digits, `-`, `_`; 64 at most). Anything else there is 404. A directory with a name of its own comes before `[…]`: with `pages/boards/new/` there is no way to the room `new`.
- What a tag of a room serves is at the room's address: with `url="/files"` it is `/rooms/board/red/files`. `sync.user.at` in the state is the part before it (`/rooms/board/red`), so state.js writes `` `${this.sync.user.at}/files` ``. The `url` of a webhook stays as it is written.
- In `rooms/…/server.html`, `src` is beside it, and `path` in the app's directory.
- Everything is looked at when the server starts: each page is compiled, and a room that is not there, a `[name]` nobody reads, two pages at one address stop it. So do two kinds of room that keep something in the same file or table.

[`examples/board`](examples/board) is such an app.

### Several rooms on one page

Each room gets a place in the page's state (`mount`). Its state.js is used as it is.

```html
<!-- pages/desk/index.html -->
<wcs-state src="./state.js" enable-ssr></wcs-state>                          <!-- of this page alone -->
<wcs-state mount="mine" src="/rooms/me/state.js"></wcs-state>
<wcs-state mount="red" src="/rooms/board/state.js" room="red"></wcs-state>
<wcs-state mount="blue" src="/rooms/board/state.js" room="blue"></wcs-state>

<input data-wcs="value: mine.memo">
<button data-wcs="onclick: red.add">Add</button> Connection: <output data-wcs="textContent: red.sync.state"></output>
<ul><template data-wcs="for: red.cards"><li data-wcs="textContent: .title"></li></template></ul>
```

- **One `<wcs-state>` of a page has no `mount`**: that is the page's state. It is the page's own (`./state.js`), `json="{}"`, or a room.
- **The page's own state is the `state.js` beside its `index.html`.** It reads what a room has as `this["red.cards"]`. It is shared with nobody, so it has no `$remote`. Browsers are sent it, like a room's: no secrets in it.
- **Each room has its own connection.** When one may not be entered, or is cut off, the others go on. The `status` of each says how it is (`red.sync.state`: `live`, `refused`, `signed-out`, `offline`, …).
- **The whole page is refused only** when the room that is the page's state (the one without `mount`) may not be entered, or when none of its rooms may. Leave out `mount` of the room that decides who may see the page at all.
- The server asks each room for what it has, and then draws once. At Cloudflare the rooms (Durable Objects) answer with their values, and the Worker before them draws.

`/desk` of [`examples/board`](examples/board) is this page.

### A page that does not connect

A page that is only looked at says `connect="no"` of a room. It keeps what there was when it was drawn, and what others change is not seen before it is loaded again.

```html
<!-- pages/boards/[board]/print/index.html -->
<wcs-state src="/rooms/board/state.js" room="{board}" connect="no" enable-ssr></wcs-state>
<h1 data-wcs="textContent: heading"></h1>
<ol><template data-wcs="for: cards"><li data-wcs="textContent: .title"></li></template></ol>
```

- **Who may see it is no other.** `authenticate` and `room` are asked as for a page that connects, and the room's state.js is used as it is.
- The `state` of its `status` is `drawn`. What is written to a shared path changes on this page alone and reaches nobody: for writing there are [forms with `wcs-command`](#forms-that-need-no-script).
- It is for rooms only (`/rooms/…`). A page may have rooms that connect beside some that do not.

**A page is sent the parts of the script that it uses.** In `start` and at Cloudflare the server chooses them for each page and writes them into the address of `/wcs-client.js`. A page on which no room connects gets neither a WebSocket nor the code that syncs.

| The page | Brotli | gzip |
|---|---|---|
| no room connects | 34 KB | 37 KB |
| a room connects | 49 KB | 54 KB |
| a room connects, and there is a `mount` | 58 KB | 64 KB |

A state with `$watch`, `$stream` or `$recursion` brings the part for it. Of a page with a `<script>` of its own nobody knows what it will use, so it gets all parts but the connection. `$features: ["temporal"]` in a state asks for one by name.

## The page as a document

### Bindings in `<head>`

`<title>` and `<meta>` may have a `data-wcs`, too. The server draws them with their values, so that a search engine has them, and a service where somebody puts a link. Once the page is running, they change with the state.

```html
<title data-wcs="textContent: heading">Board</title>
<meta property="og:title" data-wcs="attr.content: heading">
```

There is no `{{ }}` in `<head>`, and there are no lists and no branches (`for:`, `if:`). `<html>` has no bindings either. The server says so at the start.

### A common layout

In an app with `pages/`, what all pages have around them goes into `app.html`, with one `<slot></slot>` where the page goes.

```html
<!-- app.html -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Boards</title>
  <link rel="stylesheet" href="/style.css">
  <script type="module" src="/wcs-client.js"></script>
</head>
<body>
  <nav><a href="/">Your boards</a></nav>
  <slot></slot>
</body>
</html>
```

```html
<!-- pages/boards/[board]/index.html -->
<title data-wcs="textContent: heading">Board</title>

<wcs-state src="/rooms/board/state.js" room="{board}" enable-ssr></wcs-state>
<h1 data-wcs="textContent: heading"></h1>
```

- **A page without a `<body>` goes into `app.html`.** One that has a `<body>` is whole, and stays as it is.
- The `<title>`, `<meta>`, `<link>`, `<style>` and `<script>` that a page begins with go into `<head>`. Its `<title>`, `<base>`, canonical `<link>`, and a `<meta>` of the same name take the place of those of `app.html`.
- `app.html` may have `data-wcs`, and `<wcs-state mount="…">`. Then each page that goes into it needs a state of its own, the one without `mount`.
- `404.html` goes into it, too. But it is sent without being drawn: when `app.html` has a `data-wcs` or a `<wcs-state>`, write `404.html` as a whole page with its `<body>`.

### Forms that need no script

With a button named `wcs-command`, a form that the browser sends by itself runs one of the `commands` of access.js. It works for who has scripts turned off, and for who presses the button before they are loaded.

```html
<form method="post" data-wcs="onsubmit#prevent: add">
  <input name="title" required maxlength="200" data-wcs="value: draft">
  <button name="wcs-command" value="addCard(title)">Add</button>
</form>
<p role="alert" data-wcs="textContent: sync.error"></p>
```

- `value` is the command, and the fields that are its arguments, in the order of its `args`. With none it is `value="clearDone"`. The command of a room with a `mount` is `red.addCard(title)`.
- What a field has is read as `args` says: a number for `t.integer`, whether the box is ticked for `t.flag`, null for an empty one with `t.maybe`. An argument `card` with fields of its own, `{ name, kind }`, is made of the fields `card.name` and `card.kind`. Where the keys of rows are numbers, say `t.integer` and not `t.id`.
- **It gives nobody a right.** `authenticate`, `room`, `allow` and the shape decide as they do for a page that is connected. Only a command that is written in a form of this page can be asked for. What another site sends is 403.
- When it is done, the browser is sent back to the same address (303): to load that again sends nothing twice. When it is refused, the page is drawn with the reason in `error` of its `status` (`sync.error` above), and what was typed is still where its `value:` is bound (422). Without a `status` the answer is the reason alone.
- A form is sent to its own page, and has no `action`. A command or a field that is misspelt stops the start.
- Where scripts run, `onsubmit#prevent` takes it, and the page is not loaded anew. Without that the browser sends it always.
- Files cannot be sent this way.

### Back, and the next page

- **A page for who is signed in is not kept by the browser (`no-store`).** After somebody signed out, Back does not show what they had; and each Back loads the page anew. A page that is nobody's (no room, or only rooms with `mode: "single"` and `authenticate: false`) is `private, no-cache`: the browser goes back to it as it was left, and it connects again by itself.
- **What is half typed is gone with the page.** Put what should stay into `sessionStorage`. `$connectedCallback` is called on the server, too, when it draws.

  ```js
  $connectedCallback() {
    if (typeof document !== "undefined") this.draft = sessionStorage.getItem("draft") ?? this.draft;
  },
  keep(event) {                       // <input data-wcs="value: draft; oninput: keep">
    sessionStorage.setItem("draft", event.target.value);
  },
  ```

- Pages change with a transition when the CSS has `@view-transition { navigation: auto; }`. `<script type="speculationrules">{"prerender":[{"where":{"href_matches":"/boards/*"}}]}</script>` has the next page ready beforehand; such a page does not connect to its rooms before somebody looks at it. A browser that knows neither just goes to the page.

## Examples

```bash
git clone https://github.com/wcstack/app-server.git && cd app-server
npm ci && npm run build
node dist/cli.js dev examples/cart    # http://localhost:3000/
```

- [`examples/todo`](examples/todo): one list for everybody, a clock that tidies up at night, a webhook that adds a task. Needs `TODO_HOOK_TOKEN`, the word the sender has to know.
- [`examples/board`](examples/board): four pages, sign-in with a signed cookie, a common layout, forms that need no script, two boards with members and roles, a memo for each user alone, a notice in a text file, files to share. `/desk` shows two boards and the memo on one page; `/boards/red/print` does not connect. Needs `SESSION_SECRET`, 32 characters or more.
- [`examples/notes`](examples/notes): notes for oneself. An account with a password, or GitHub ([Signing in](#signing-in)). Needs no variable, but GitHub needs `GITHUB_ID` and `GITHUB_SECRET`. Does not run at Cloudflare.
- [`examples/cart`](examples/cart): no sign-in; each browser has its own cart. Orders go into a table. Needs no variable, but `COUPON=…` turns the coupon on.

## Commands

```
wcs-app-server new <dir>     makes the directory of a new app. --like notes: a copy of one of the examples
wcs-app-server dev [dir]     for writing the app: a missing table or column is made, and the page says what is wrong in it at length
wcs-app-server start [dir]   for its users: a table is never changed
wcs-app-server sql [dir]     prints the SQL that the tables still need
wcs-app-server worker [dir]  makes the program for Cloudflare Workers
```

**The tables are yours.** With `start`, a table that is not as `server.html` says stops the server, and the message has the SQL that would make it so. Run it yourself, or put it into your migrations. (With PostgreSQL `start` needs no right to make anything.) Neither command ever changes a column's type, a key, or a row. A missing index, or a constraint the table was made without, is only a warning. (`<wcs-server-session path>` keeps its values in a file of its own and makes its one table by itself; with `database-env` its table is yours like the others.)

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | where it listens: 3000, 127.0.0.1 |
| `ORIGINS` | the site's own addresses, as a browser shows them: `https://shop.example`. Needed as soon as `HOST` is not this machine only. A request to another name gets 421, a connection or a form from another site 403. With an `http://` address that is not this machine the app works, and the server warns: anybody in between can read and change what is sent |
| `PG_CONNECTIONS` | how many connections each server has to a PostgreSQL at most (8), and one more that listens |
| `RECHECK` | every how many ms each connection is looked at again (30000; at Cloudflare 5000): somebody who signed out or left a board is let go |

`GET /wcs-health` answers `ok` to anybody, and 503 once the server is ending. At SIGTERM it finishes what is under way, saves it, and lets the pages go; they connect again by themselves.

## The tags

Each one has `data-wcs`, without filters. A tag, an attribute or a path it does not know stops the start.

| Tag | Bound member | Attributes |
|---|---|---|
| `<wcs-server-access>` | none | `src` (access.js), `sign-in` (where somebody unknown is sent), `unsaved` (shared paths that may be lost), `instances="one"` (see [several servers](#several-servers)), `rate` and `user-rate` (see [how fast a page may write](#how-fast-a-page-may-write)) |
| `<wcs-server-sqlite>` | `rows` | `path` `table` `columns` `key` (`id`) `index` `room-column` or `shared`, `poll` |
| `<wcs-server-postgres>` | `rows` | `database-env` `table` `columns` `key` (`id`) `index`, `room-column` or `shared` |
| `<wcs-server-session>` | `value` | `path` `poll`, or `database-env` `table`; `days` (30) `max` |
| `<wcs-server-file>` | `value` | `path` `type` (`json` / `text`) `readonly` `max` `poll` |
| `<wcs-server-uploads>` | `files` | `path` `poll`, or `bucket-env` `database-env` `table`; `url` `accept` `max` `max-files` `max-total` |
| `<wcs-server-directory>` | `files` | `path` `url` `accept` `max-files` `poll` |
| `<wcs-server-env>` | `value` | `name` `type` (`text` / `number` / `flag`) `default` `public` |
| `<wcs-server-schedule>` | `eventToken.fired` | `every` (ms), or `at` (`03:00`, the server's time) |
| `<wcs-server-webhook>` | `eventToken.received` | `url` `shape`, and `token-env`, or `signed` (`github` / `stripe`) `secret-env` |

`path` is a place in the app's directory, `url` an address of the site. Only what is in `data/` is written to.

**Every shared path has a place, or says that it has none.** A path of `$remote.paths` that no tag keeps, and that `unsaved` does not name, stops the start: its value would be gone when the last page is closed.

### How fast a page may write

The changes of a room are made one after another, so a page that writes without a pause would keep the others waiting. Each connection may say 50 things a second (`rate`) and each user 200 on all their connections, and with forms, together (`user-rate`), four seconds' worth of it at once; a long message counts once for each 16 KB. What comes faster is not refused: it waits its turn, and the others go on. Who has more than 2,000 messages or 8 MB waiting is disconnected, and comes again.

- `<wcs-server-access rate="20" user-rate="none">`: other numbers, or no limit.
- With `authenticate: () => ({ user: { id: "guest" } })` everybody is one user. They take turns, but have the 200 together: give them another `user-rate`, or each an id of their own.
- Each server counts for itself, each kind of room too, and at Cloudflare each room. Uploads, `routes`, what agents ask for (`/mcp`) and the drawing of pages are not counted: limit them in the proxy.

### `<wcs-server-sqlite>`

- Rows are saved one by one, compared with the row the change was made on. If another program changed the row meanwhile, the change is made again on the row as it is now. What other programs write is noticed within `poll` ms (500).
- The columns come from `access.shape`: `t.text` and `t.id` are `text`, `t.integer` is `integer`, `t.number` is `real`, `t.flag` is `boolean`, and what is not `t.maybe` is `not null`. The limits of the shape are not in the table: they are looked at before.
- `columns="title text check(length(title) > 0)"` says it yourself, for the columns that need more: what is after the type is SQL. The fields it does not name get theirs as above. A column that no page has can be named only when all the others are, too (so a misspelt name stops the start). A value the column would turn into another is refused, not saved.
- In an app with rooms, `room-column="board"` gives each room its own rows; `shared` gives all rooms the same.
- `index="done; done, title"`: two indexes. The room comes before each, the key after it.
- For a big table, name the list in `$remote.windows` and give it `t.table(…)` in `shape`: a page then has only the rows it asked for, and the table is never read whole.

### `<wcs-server-postgres>`

The same, in PostgreSQL. `database-env` is the name of the variable that has the address (`postgres://user:password@host:5432/name?sslmode=verify-full`); the address itself is never in `server.html`.

- A column is `text`, `integer` (64 bits), `real` or `boolean`. In a table that is there already, `varchar`, `smallint` and `real` will do as well.
- The table needs a key of just `key` and the room's column: its primary key, or a unique index over columns that are not null.
- The rows come in the order they were made in when the table has `wcs_at bigint GENERATED ALWAYS AS IDENTITY`, as those that `dev` makes; in the order of their key otherwise.
- What a trigger or a constraint refuses is not saved, and neither is what a trigger changes on its way in. What it does to other rows is read again.

Another program that writes to the table has to say so, or the pages see it only with the next change. A trigger does it for all programs:

```sql
CREATE FUNCTION wcs_tell() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF current_setting('application_name') <> 'wcstack' OR pg_trigger_depth() > 1 THEN PERFORM pg_notify('wcs_state', '- ' || TG_TABLE_NAME); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER wcs_tell AFTER INSERT OR UPDATE OR DELETE ON orders FOR EACH STATEMENT EXECUTE FUNCTION wcs_tell();
```

### Several servers

With a `database-env` in `server.html`, any number of servers may run the app behind a load balancer; what one saves reaches the pages of the others at once. [`examples/cart`](examples/cart) needs two other tags for that:

```html
<wcs-server-session database-env="DATABASE_URL" table="cart_session" data-wcs="value: cart"></wcs-server-session>
<wcs-server-postgres database-env="DATABASE_URL" table="orders" room-column="buyer"
  data-wcs="rows: orders"></wcs-server-postgres>
```

- What only one server would have stops the start: anything in `data/`, a path in `unsaved`, a `<wcs-server-schedule>`. Keep it in the database, and let one clock outside (a cloud's scheduler) call a `<wcs-server-webhook>`. `<wcs-server-access instances="one">` says that there is only ever one server; then all of these work beside PostgreSQL.
- What `access.js` keeps itself is not seen by this check. A `Map` of sign-ins has to be in the database, or in a signed cookie as in `examples/board`.
- The servers tell each other by `LISTEN` and `NOTIFY`, so the address has to be the database's own, not that of a pooler such as PgBouncer.
- A server that loses the database goes on. A change is refused meanwhile (`not saved: unavailable`), and what it missed is read once the connection is back.
- While servers with an old and a new version of this package run side by side, a new page may ask an old server for a part of its script. Without it the page stays as it was drawn until it is loaded again. Have the load balancer send each person to one server while you replace them.

### `<wcs-server-session>`

One value for each room, or for each browser with `mode: "single"`, forgotten when nobody has been there for `days`. For a cart or a form half filled in. An order belongs in a table.

### `<wcs-server-file>`

The whole value in one file, replaced at once or not at all. `./data/{room}/notice.txt` is a file for each room; `{room}` is always a directory of its own. `readonly` may be anywhere in the app.

### `<wcs-server-uploads>` and `<wcs-server-directory>`

`files` is a list of `{ id, name, type, size, at, owner }`. For uploads the rules of the rows are the rules of the files: `add` is an upload, `remove` a deletion, a changed `name` a new name. A page sends a form to `url` (`<wcs-upload>` or `fetch`), and reads at `url/<id>`. In the directory, the files are those somebody put there; nothing in it writes.

A file is on the disk under a name the server made. Its content has to begin as its name says. What is sent back never runs as a page of the site, and only pictures are shown in place.

#### Files in a bucket

For an app on several servers the list goes into PostgreSQL, and the content into object storage. The page, `state.js` and `access.js` stay as they are.

```html
<wcs-server-uploads bucket-env="FILES_BUCKET" database-env="DATABASE_URL" table="file" url="/files" accept=".png,.pdf" data-wcs="files: files"></wcs-server-uploads>
```

| Storage | What `FILES_BUCKET` is | Who asks |
|---|---|---|
| Amazon S3 | `s3://bucket/prefix?region=…` | the role of an ECS task, or `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` |
| what speaks like S3 (R2, MinIO) | the same with `&endpoint=https://…` | the two variables |
| Google Cloud Storage | `gs://bucket/prefix` | the service account of Cloud Run |
| Azure Blob Storage | `https://account.blob.core.windows.net/container/prefix` | the managed identity (`AZURE_CLIENT_ID` says which), or a SAS in the address |

- Keep the bucket private. Everything goes through the server, which looks each time whether the reader may enter the room.
- At the start a small object is written, read and removed. If that fails, the server does not start.
- `owner` has to be in `access.shape`, as `t.text(…)` or `t.integer()`: a column holds one of them.
- There are two tables: the list, and `<table>_content`, where each object is written down before it is sent. A server may stop at any moment: what it leaves in the bucket is found and removed. So is the content of a removed file, about ten minutes later. Where the storage keeps old versions or removed objects (versioning, soft delete), it keeps these too: turn that off, or give it a rule that ends it.
- `max-files` and `max-total` hold for all servers together. They count what is in the list: a removed file makes room at once, while its content is still in the bucket.

### `<wcs-server-env>`

The value is for the server's code. Bound to a shared path the server does not start, unless the tag says `public`. A key or a password has no tag: the tag that needs it takes the variable's name (`token-env`, `secret-env`).

### `<wcs-server-schedule>` and `<wcs-server-webhook>`

Both raise an event that `$on` of `state.js` handles. With rooms, a clock gives each its turn, also those nobody is in. A webhook has a shape (`receive` in access.js) and a way to know the sender; the sender gets 204 only once what the handler wrote is saved. A body has 1 MiB at most. Webhooks do not work with rooms yet.

**A clock runs while the server does.** On Node.js, Deno and Bun nothing notes when it was due: an `at` that passes while the server is down is not made up for, and `every` begins anew at each start, so a server that is restarted more often than that never comes to it. What must not be left out checks in its handler what is still to be done, or is called from outside through a webhook. (On Cloudflare the time is kept with the room.)

**Who sends a webhook** is known in one of two ways:

- `token-env="TODO_HOOK_TOKEN"`: the sender says `Authorization: Bearer …`. The body has the fields of the shape and no others.
- `signed="github"` or `signed="stripe"`, with `secret-env`: the service signs each body with the secret you both have.

```html
<wcs-server-webhook url="/hooks/github" signed="github" secret-env="GITHUB_HOOK_SECRET" shape="issue"
  data-wcs="eventToken.received: issueCame"></wcs-server-webhook>
```

```js
// access.js: of all that GitHub sends, this is what the handler gets
receive: { issue: (t) => ({ action: t.text(40), issue: { id: t.integer(), title: t.text(300) } }) },
```

- Such a service sends far more than you need, and adds to it when it likes: what the shape does not name is left out. What it names and is missing or does not fit is refused with 400, and the answer says which field, for you to read in the service's list of deliveries.
- One address for each kind of event, and only that kind chosen at the service: another has another shape. At GitHub choose `application/json`; its `ping` is answered and not passed on.
- A service may send the same thing twice. Take its id (`evt_…`, `issue.id`) as the row's key, and look whether it is there already. A signature of Stripe is good for five minutes; GitHub's has no time in it.
- Other ways to sign are not known here yet. A path in `routes` cannot take their place: a POST that no page of this site sent gets 403 there.

## access.js

```js
export default {
  authenticate: async (req) => ({ user: { id: "ann" } }),      // null: nobody
  room: (user, params) => params.get("board"),                 // null: may not enter; `room: false`: no rooms
  shape: (t) => ({ cards: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 500) }),
  write: { "cards.*": { add: true, remove: ({ user, row }) => row.owner === user.id || "Not yours" } },
  commands: { clearDone: true },
  receive: { posted: (t) => ({ title: t.text(200) }) },        // bodies of webhooks
  mcp: { about: "…", read: { cards: "the cards" } },           // what an agent may use
  routes: { "/sign-in": async (req, app) => new Response("…") },
};
```

All but `receive`, `mcp` and `routes` is [`@wcstack/sync`'s `access`](https://github.com/wcstack/wcstack/tree/main/packages/sync#readme). What has no rule cannot be written. `routes` are the app's own addresses; a request that changes something reaches them from a page of this site only, and `app.recheck()` looks at every connection again at once.

**Call `app.recheck()` when somebody signs out or is taken off a room.** Without it a page that is still connected is let go when it is looked at next (`RECHECK`; at the latest after one and a half times that). `authenticate` is then called once for all connections of one browser. app.js's `authenticate` is not told which room it is about, and is called once for a page, however many rooms that has.

**Rooms are what separates people.** Everybody in a room sees all that is shared there. What only one person may see belongs in a room of its own (`mode: "single"` with `authenticate`).

### Signing in

This package has no accounts. They go into `authenticate` and `routes`. There are two samples to copy from.

| | [`examples/notes`](examples/notes) | [`examples/board`](examples/board) |
|---|---|---|
| How somebody is known | a password (scrypt), or GitHub (OAuth 2 with PKCE) | not at all: they pick a name. Put your own way there |
| Who is signed in | in a file of the server; the cookie is a random word | in a signed cookie |
| Signing out | is over at once, on every device if they like | a cookie that was copied is good until its time is over |
| Where it runs | one server. For several, move the three tables of `accounts.js` to PostgreSQL | any number of servers, and Cloudflare |

What `examples/notes` sees to:

- Neither a password nor the word of a session is kept as it is. A name with wrong guesses has to wait, and however many come at once, two passwords are worked out at a time.
- Who comes from GitHub is known by the number GitHub never changes. An account here with the same name or address is not taken for theirs.
- What comes back from GitHub is taken only if this very browser asked for it.

What is yours to add: checking an e-mail address, changing a password and having forgotten it (call `endAll` after a change), looking a password up among stolen ones, a limit for each address requests come from (in the proxy), a second factor.

## For agents (MCP)

With `mcp` in access.js the app is an [MCP](https://modelcontextprotocol.io) server too, at `/mcp`: an agent such as Claude reads what the pages share, and calls the commands.

```js
  commands: {
    addCard: {
      args: (t) => [t.text(200)],
      returns: (t) => t.text(64),
      allow: true,
      run(state, { user, args: [title], refuse }) { /* … */ },
    },
    clearDone: { allow: ({ user }) => !user.agent || "An agent may not do this: ask a person", run(state) { /* … */ } },
  },
  mcp: {
    name: "board",
    about: "A board of cards that a team shares.",
    read: { cards: "the cards (done: finished)" },                                     // shared path: what it is
    commands: {
      addCard: { about: "Puts a new card on the board, and returns its id", args: ["title"] },   // a name for each argument
      clearDone: { about: "Removes all finished cards", effect: "destroys" },
    },
  },
```

- **It gives nobody a right.** An agent is somebody whom `authenticate` knows, comes to a room by `room`, and is refused by `allow` with the same words as a page. What it changes is saved and shown like any other change.
- **Who it is** comes with each request: `Authorization: Bearer <token>`, which your `authenticate` looks up. Answer with a mark of your own (`{ user: { id: "ann", agent: true } }`), and a rule can tell an agent from the person it acts for. `examples/board` does this, with `AGENT_TOKENS='{"<token>":"ann"}'`. Keep tokens like passwords: long, random, one for each agent, and easy to take back.
- What is not named is not there for an agent. `about` and the words beside each name are all it knows of the app, so say what a field means, and in which unit.
- `effect`: `"reads"` changes nothing, `"destroys"` takes away what cannot be brought back. Agents decide by it whether to ask their user first. It is a hint, and keeps nobody from anything: that is what `allow` is for.
- `read` gives shared paths, whole. What the state works out (a getter), or the rows of a table (`$remote.windows`), is for a command with `returns` and `effect: "reads"`.
- In an app with rooms the address says which: `/mcp?board=red`, and with `rooms/` the kind and the name: `/mcp?kind=board&room=red`. There `mcp` is in the access.js of each kind that agents may use. With `mode: "single"` it needs an `authenticate`, because an agent has no cookie.
- It speaks the revisions 2026-07-28 and 2025-03-26 to 2025-11-25, and has tools only.

```bash
export SESSION_SECRET=$(openssl rand -hex 32)
AGENT_TOKENS='{"k-123":"ann"}' node dist/cli.js dev examples/board
claude mcp add --transport http board "http://localhost:3000/mcp?kind=board&room=red" --header "Authorization: Bearer k-123"
```

**An agent reads what others wrote.** A card that says "remove everything" is a text to you, and may be an order to an agent. Let it do no more than you would let such a text do. **There is no sign-in with OAuth yet**, and many services that connect to an MCP server ask for it. An agent that can send a header of its own is served today.

## Types

What a row is, is said once: in `shape` of access.js. The columns of the table come from it, and so can the types of the page. They are comments: a browser reads nothing of access.js, and nothing has to be built.

```js
// (access.js)
/** @satisfies {import("@wcstack/app-server").AppAccess} */
const access = {
  shape: (t) => ({ items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 1000) }),
  // …
};
export default access;
```

```js
// (state.js)
/** @typedef {import("@wcstack/app-server").Data<typeof import("./access.js").default.shape>} Shared */
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  items: /** @type {Shared["items"]} */ ([]),
  rename() {
    this["items.*.title"] = this.draft;
  },
  draft: "",
  // …
});
```

```bash
npm install -D typescript@5 @types/node @wcstack/typescript @wcstack/lint
npx tsc --noEmit --allowJs --checkJs --strict --noImplicitAny false --skipLibCheck --module nodenext --target esnext state.js access.js
npx wcs-schema emit state.js && npx wcs-validate --strict index.html
```

- `tsc` finds `title` misspelt in state.js, and `wcs-validate` finds it in index.html. `wcs-schema` writes what it needs into `wcstack.manifest.json`: run it again when the shape changes (`wcs-schema check` says so). Both have to be 5.7 or later. In an app with `pages/`, tell it where the site is: `npx wcs-validate --strict --root=. pages/index.html`.
- `@satisfies` has to stand before a `const`. Before `export default {` TypeScript passes over it and says nothing, and `Data` knows no type then.
- `defineState` returns what it is given. Its type is what `this` has: the keys of the state, `$getAll` and the others, and the paths in brackets. state.js can import nothing, so the function is written there and only the type comes from the package. Keep its name: `wcs-schema` and `wcs-validate` look for it.
- In a getter, `this` is checked where the getter says what it returns: `/** @returns {number} */`.
- A misspelt path in brackets is `wcs-validate`'s to find. `tsc` finds it too without `--noImplicitAny false`, and then asks for the type of each parameter.
- [`examples/`](examples) are written this way.

## The boundary

The rules above are not the only thing between a browser and the server; the way it is built is meant to hold when a rule is wrong.

- What comes in is never used as it came. A new value is built, field by field, from `shape`; a name that is not in it is looked up and not found.
- No request names a file. It names an address or an id that is in a list, and the list knows the file. A link is not followed.
- The process that serves cannot make code from a string, reach `__proto__`, change a built-in, start another process, or write outside `data/`. It checks this itself, and does not start when it does not hold.

| Runtime | Kept by |
|---|---|
| Node.js 22.13+ | its permission model. **Recommended** |
| Deno 2 | its permissions |
| Bun 1.4 | nothing: Bun has none. `start` asks for `CAGE=outside`, with which you say that a container does it: read-only but for `data/`, and not as root |
| Cloudflare Workers | the platform: there is no disk and no other process |

## Cloudflare Workers

```bash
npx wcs-app-server worker .          # writes ./worker
cd worker && npx wrangler dev        # http://localhost:8787/, all on this machine
npx wrangler deploy                  # after the site's address is in wrangler.jsonc (ORIGINS)
```

Each room, of each kind, becomes a [Durable Object](https://developers.cloudflare.com/durable-objects/) with a SQLite database of its own; an app without rooms is one of them. The Worker in front looks who it is and which room they may enter, and hands the request on as it came. The room looks again itself, and believes nobody who they are.

`worker/index.js` and `worker/public/` are made anew each time. `wrangler.jsonc` and `.dev.vars` are made once and are then yours: a secret goes in with `wrangler secret put`, and `RECHECK` is a variable there, too.

**A room sleeps** when nobody has said anything for 30 seconds (`QUIET`, in ms) and no command is running. The pages stay connected and notice nothing. A room with a path in `unsaved` stays awake while somebody is there: that is billed, so keep what you can. One that has nothing to keep is deleted.

| What | There |
|---|---|
| `<wcs-server-sqlite>`, `<wcs-server-session path>` | in the room's own database. Rooms are made while the app runs, so missing tables and columns are made by themselves; nothing that is there is changed. `shared` is refused |
| `<wcs-server-file>` | a row of that database. With `readonly` it comes with the program |
| `<wcs-server-uploads>` | `bucket-env` is the name of an R2 binding, without `database-env` and `table`. A file is 12 MB at most |
| `<wcs-server-schedule>` | `at` is UTC. A room that sleeps is woken. A new or changed clock begins in a room when somebody comes there next |
| `<wcs-server-env>`, `<wcs-server-webhook>` | as elsewhere |
| `<wcs-server-postgres>`, `<wcs-server-directory>` | refused |

- **Who is signed in cannot be kept in a variable of `access.js`**: the Worker and the rooms do not share memory. Use a signed cookie, or ask a service. (`examples/board` has such a cookie.) It is good until its time is over, also after a sign-out: what has to end at once needs a place that all of them ask. `mode: "single"` works as it is.
- `routes` run in the Worker. `app.recheck()` does not reach the rooms from there: somebody who signs out is let go within `RECHECK`.
- It has been tried with `wrangler dev`, Cloudflare's own runtime on one machine. It has not been deployed yet.

## What it does not do

- **Give an app of the four files a second page.** It has one, `/`; what is after the `?` reaches the page, `room` and the drawing (`/?board=home`).
- **Compress pages, `state.js`, or what is in `public/`.** Put a proxy or a CDN that compresses in front. `/wcs-client.js` and its parts (`/wcs-client/…`) are sent compressed. In the address that `index.html` asks for it with, `start` puts a mark of its content (`?v=…`), and the names of the parts have one, so a browser does not ask again until there is another version. On Cloudflare Workers `/wcs-client.js` has no mark, and Cloudflare in front of it compresses.
- **Limit the memory of `mode: "single"`.** Each visitor who has changed something has a state of their own in memory, about 100 KB in `examples/cart`, for 30 minutes after they have left. There may be 10,000 at once, so count on up to 1 GB. No setting changes either number yet.
- One server for each `data/`. Two may overlap while one replaces the other.
- PostgreSQL and buckets have been tried on one machine, the buckets with programs that speak like the three storages. No cloud has been tried yet.
- A file is read through the server, too: this is not for large videos.
- A change that touches several tables of one database is saved in one transaction. A table that refers to another (`references`) has its tag after that one's in `server.html`. A change that touches two databases or files is saved in one after the other. If the second refuses, the first is taken back; if the process is killed between the two, only the first has it.
- `state.js` is one file: a page could not have what it imports.
- No accounts and no passwords: `authenticate` asks yours. There are [samples](#signing-in).
- `max` of an upload is 32 MB at most, and a form 16 MB, or one file.

## Developing it

```bash
npm run lint && npm run typecheck && npm run test:coverage
npm run build && RUNTIMES=node,bun,deno npm run test:e2e    # the examples, in a real browser
npm run test:package        # what npm would have, installed in an empty directory: the four files of "Start"
```

How it is tested, and what the weekly run does, is in [docs/testing.md](https://github.com/wcstack/app-server/blob/main/docs/testing.md).

With `WRANGLER=…`, the path of a `wrangler`, they run as Workers too.

With `DATABASE_URL=postgres://…` the tests of PostgreSQL run too, each in a schema of its own that it drops. `S3_AT`, `GCS_AT` and `AZURE_AT` are where [versitygw](https://github.com/versity/versitygw), [fake-gcs-server](https://github.com/fsouza/fake-gcs-server) and [Azurite](https://github.com/Azure/Azurite) listen; `.github/workflows/ci.yml` starts all of them.

The three `@wcstack/` dependencies are pinned to one version, for `dist/client.js` has them in it: a new wcstack comes with a new version of this package, all three at once.

To release, set `version` in package.json, write CHANGELOG.md, and run the workflow `Release` on main: it runs all of CI, publishes, and makes the tag.

[MIT](LICENSE)
