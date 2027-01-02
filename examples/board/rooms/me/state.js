// (the types come from `shape` of access.js. A browser does not read this line: it is a comment)
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  $remote: { paths: ["memo"], status: "sync" },
  memo: "",
  sync: /** @type {any} */ (null),
  get me() {
    return this.sync?.user?.id ?? null;
  },
  /** @returns {{ name: string, role: string }[]} */
  get boards() {
    return this.sync?.user?.boards ?? [];
  },
  /** @returns {string} */
  get "boards.*.url"() {
    return `/boards/${this["boards.*.name"]}`;
  },
});
