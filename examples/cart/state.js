// The page's state, and the server's: both run this file.
// (the types come from `shape` of access.js. A browser does not read this line: it is a comment)
/** @typedef {import("@wcstack/app-server").Data<typeof import("./access.js").default.shape>} Shared */
// (what types `this`, and its paths in brackets. It returns what it is given)
/** @type {typeof import("@wcstack/app-server").defineState} */
const defineState = (state) => state;

export default defineState({
  $remote: { paths: ["products", "cart", "orders"], status: "sync" },
  $listKeys: { products: "id", "cart.items": "id", orders: "id" },
  products: /** @type {Shared["products"]} */ ([]),
  cart: /** @type {Shared["cart"]} */ ({ items: [], discount: 0 }),
  orders: /** @type {Shared["orders"]} */ ([]),
  // (the server's alone)
  coupon: null,
  sync: /** @type {any} */ (null),
  code: "",
  problem: "",
  /** @returns {Shared["products"][number] | undefined} */
  get "cart.items.*.product"() {
    return this.products.find((p) => p.id === this["cart.items.*.id"]);
  },
  /** @returns {string} */
  get "cart.items.*.name"() {
    return this["cart.items.*.product"]?.name ?? "(no longer sold)";
  },
  /** @returns {number} */
  get "cart.items.*.sum"() {
    return (this["cart.items.*.product"]?.price ?? 0) * this["cart.items.*.count"];
  },
  get total() {
    const sum = this.$getAll("cart.items.*.sum", []).reduce((a, b) => a + b, 0);
    return Math.floor((sum * (100 - this["cart.discount"])) / 100);
  },
  put(event, i) {
    const { id } = this.products[i],
      items = this["cart.items"];
    this["cart.items"] = items.some((r) => r.id === id) ? items.map((r) => (r.id === id ? { ...r, count: r.count + 1 } : r)) : items.concat({ id, count: 1 });
  },
  drop(event, i) {
    this["cart.items"] = this["cart.items"].toSpliced(i, 1);
  },
  useCoupon() {
    return this.ask("useCoupon", this.code);
  },
  order() {
    return this.ask("order");
  },
  async ask(name, ...args) {
    this.problem = "";
    try {
      await this.$remoteCall(name, ...args);
    } catch (/** @type {any} */ e) {
      this.problem = e.message;
    }
  },
});
