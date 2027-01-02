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
