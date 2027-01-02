// The page's state, and the server's: both run this file.
// (the types come from `shape` of access.js. A browser does not read this line: it is a comment)
/** @typedef {import("@wcstack/app-server").Data<typeof import("./access.js").default.shape>} Shared */
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  $remote: { paths: ["notes"], status: "sync" },
  $listKeys: { notes: "id" },
  notes: /** @type {Shared["notes"]} */ ([]),
  sync: /** @type {any} */ (null),
  draft: "",
  get me() {
    return this.sync?.user?.name ?? "";
  },
  add() {
    const text = this.draft.trim();
    if (!text) return;
    this.notes = this.notes.concat({ id: crypto.randomUUID(), text });
    this.draft = "";
  },
  remove(event, i) {
    this.notes = this.notes.toSpliced(i, 1);
  },
});
