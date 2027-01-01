// The page's state, and the server's: both run this file.
// (the types come from `shape` of access.js. A browser does not read this line: it is a comment)
/** @typedef {import("@wcstack/app-server").Data<typeof import("./access.js").default.shape>} Shared */
// (what types `this`, and its paths in brackets. It returns what it is given)
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  $remote: { paths: ["cards", "notice", "files"], status: "sync" },
  $listKeys: { cards: "id", files: "id" },
  cards: /** @type {Shared["cards"]} */ ([]),
  notice: "",
  files: /** @type {Shared["files"]} */ ([]),
  sync: /** @type {any} */ (null),
  draft: "",
  problem: "",
  // (read once: to go to another board is to load the page again)
  search: globalThis.location?.search,
  get me() {
    return this.sync?.user?.id ?? null;
  },
  // for the page's convenience only: the server decides
  get isAdmin() {
    return this.sync?.user?.role === "admin";
  },
  /** @returns {boolean} */
  get "cards.*.fixed"() {
    return this["cards.*.owner"] !== this.me;
  },
  // (the board is in the address of the page, and has to be in the address of a file. The server that draws the page has no address of its own: it finds this one in `sync.search`)
  /** @returns {string} */
  get "files.*.url"() {
    return `/files/${this["files.*.id"]}${this.search ?? this.sync?.search ?? ""}`;
  },
  add() {
    const title = this.draft.trim();
    if (!title) return;
    this.cards = this.cards.concat({ id: crypto.randomUUID(), title, owner: this.me, done: false });
    this.draft = "";
  },
  remove(event, i) {
    this.cards = this.cards.toSpliced(i, 1);
  },
  removeFile(event, i) {
    this.files = this.files.toSpliced(i, 1);
  },
  async send(event) {
    const form = new FormData();
    for (const f of event.target.files) form.append("file", f);
    event.target.value = "";
    const answer = await fetch(`/files${this.search}`, { method: "POST", body: form });
    this.problem = answer.ok ? "" : await answer.text();
  },
  async clear() {
    this.problem = "";
    try {
      await this.$remoteCall("clearDone");
    } catch (/** @type {any} */ e) {
      this.problem = e.message;
    }
  },
});
