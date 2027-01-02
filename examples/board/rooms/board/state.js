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
  get me() {
    return this.sync?.user?.id ?? null;
  },
  get board() {
    return this.sync?.user?.board ?? "";
  },
  get heading() {
    return `Board ${this.board}`;
  },
  get url() {
    return `/boards/${this.board}`;
  },
  get printed() {
    return `${this.url}/print`;
  },
  // for the page's convenience only: the server decides
  get isAdmin() {
    return this.sync?.user?.role === "admin";
  },
  /** @returns {boolean} */
  get "cards.*.fixed"() {
    return this["cards.*.owner"] !== this.me;
  },
  // (`at`: where what belongs to this room is, `/rooms/board/red`)
  /** @returns {string} */
  get "files.*.url"() {
    return `${this.sync?.user?.at}/files/${this["files.*.id"]}`;
  },
  // (what is being written is still there after a look at another page. The server runs this, too, when it draws: there is no document)
  $connectedCallback() {
    if (typeof document !== "undefined") this.draft = sessionStorage.getItem("draft") ?? this.draft;
  },
  keep(event) {
    sessionStorage.setItem("draft", event.target.value);
  },
  add() {
    const title = this.draft.trim();
    if (!title) return;
    this.cards = this.cards.concat({ id: crypto.randomUUID(), title, owner: this.me, done: false });
    this.draft = "";
    sessionStorage.removeItem("draft");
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
    const answer = await fetch(`${this.sync.user.at}/files`, { method: "POST", body: form });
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
