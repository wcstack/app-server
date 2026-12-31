# Changelog

`@wcstack/app-server` has its own version, apart from wcstack's. Until 1.0 a minor may change names.

## 0.1.0

The first version, experimental. It needs wcstack 5.5 or later.

- An app from four files: `index.html`, `state.js`, `server.html`, `access.js`. `wcs-app-server dev`, `start`, `sql`.
- What is shared is kept in SQLite, PostgreSQL, a session, a file, or uploads (on the disk or in a bucket: Amazon S3, Google Cloud Storage, Azure Blob Storage). A directory, a variable, a clock and a webhook can be bound, too.
- Rooms, or a state for each visitor (`mode: "single"`).
- The serving process cannot make code from a string, start another process, or write outside `data/`.
- Node.js 22.13+, Deno 2, Bun 1.4, and Cloudflare Workers (`wcs-app-server worker`). No cloud has been tried yet.
