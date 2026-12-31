// The page's state, and the server's: both run this file.
export default {
  $remote: { paths: ["products", "cart", "orders"], status: "sync" },
  $listKeys: { products: "id", "cart.items": "id", orders: "id" },
  products: [],
  cart: { items: [], discount: 0 },
  orders: [],
  // (the server's alone)
  coupon: null,
  sync: null,
  code: "",
  problem: "",
  get "cart.items.*.product"() {
    return this.products.find((p) => p.id === this["cart.items.*.id"]);
  },
  get "cart.items.*.name"() {
    return this["cart.items.*.product"]?.name ?? "(no longer sold)";
  },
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
  async ask(...what) {
    this.problem = "";
    try {
      await this.$remoteCall(...what);
    } catch (e) {
      this.problem = e.message;
    }
  },
};
