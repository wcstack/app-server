# Changelog

`@wcstack/app-server` has its own version, apart from wcstack's. Until 1.0 a minor may change names.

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
