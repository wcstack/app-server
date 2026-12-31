// The page's state, and the server's: both run this file.
export default {
  $remote: { paths: ["cards", "notice", "files"], status: "sync" },
  $listKeys: { cards: "id", files: "id" },
  cards: [],
  notice: "",
  files: [],
  sync: null,
  draft: "",
  problem: "",
  get me() {
    return this.sync?.user?.id ?? null;
  },
  // for the page's convenience only: the server decides
  get isAdmin() {
    return this.sync?.user?.role === "admin";
  },
  get "cards.*.fixed"() {
    return this["cards.*.owner"] !== this.me;
  },
  // (the board is in the address of the page, and has to be in the address of a file; the server that draws the page gives it as `sync.search`)
  get search() {
    return globalThis.location?.search ?? this.sync?.search ?? "";
  },
  get "files.*.url"() {
    return `/files/${this["files.*.id"]}${this.search}`;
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
    } catch (e) {
      this.problem = e.message;
    }
  },
};
