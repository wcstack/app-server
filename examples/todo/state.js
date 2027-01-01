// The page's state, and the server's: both run this file.
// (the types come from `shape` of access.js. A browser does not read this line: it is a comment)
/** @typedef {import("@wcstack/app-server").Data<typeof import("./access.js").default.shape>} Shared */
// (what types `this`, and its paths in brackets. It returns what it is given)
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  // shared with everyone; the rest is each page's own
  $remote: { paths: ["items", "cleanedAt"], status: "sync" },
  $listKeys: { items: "id" },
  $eventTokens: ["cleanup", "posted"],
  // (heard on the server only: nothing in the page is bound to them)
  $on: {
    cleanup(state) {
      state.clearDone();
      state.cleanedAt = new Date().toISOString();
    },
    posted(state, event) {
      state.items = state.items.concat({ id: crypto.randomUUID(), title: event.detail.body.title, done: false });
    },
  },
  items: /** @type {Shared["items"]} */ ([]),
  cleanedAt: /** @type {Shared["cleanedAt"]} */ (null),
  sync: /** @type {any} */ (null),
  draft: "",
  get left() {
    return this.$getAll("items.*.done", []).filter((done) => !done).length;
  },
  add() {
    const title = this.draft.trim();
    if (!title) return;
    this.items = this.items.concat({ id: crypto.randomUUID(), title, done: false });
    this.draft = "";
  },
  clearDone() {
    this.items = this.items.filter((r) => !r.done);
  },
  // (done by the server: `commands` of access.js)
  clear() {
    return this.$remoteCall("clearDone");
  },
});
