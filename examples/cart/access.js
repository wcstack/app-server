// The server's side. It is never sent to a browser.
/** @satisfies {import("@wcstack/app-server").AppAccess} */
const access = {
  // each browser has a state of its own: no sign-in, no rooms
  mode: "single",
  days: 30,
  shape: (t) => ({
    products: t.list({ id: t.text(20), name: t.text(50), price: t.integer(0) }),
    cart: { items: t.list({ id: t.text(20), count: t.integer(1, 99) }, 50), discount: t.integer(0, 100) },
    orders: t.list({ id: t.text(64), total: t.integer(0), at: t.integer(0) }),
  }),
  // the rest (prices, discount, orders) is read-only
  write: ["cart.items"],
  commands: {
    useCoupon: {
      allow: true,
      args: (t) => [t.text(20)],
      run(state, { args: [code], refuse }) {
        if (!state.coupon || code !== state.coupon) refuse("There is no such coupon");
        state["cart.discount"] = 10;
      },
    },
    order: {
      allow: true,
      // (`total` as the server works it out, from its own prices; saved together with the emptied cart, or neither is)
      run(state, { refuse }) {
        if (!state.total) refuse("The cart is empty");
        state.orders = state.orders.concat({ id: crypto.randomUUID(), total: state.total, at: Date.now() });
        state["cart.items"] = [];
        state["cart.discount"] = 0;
      },
    },
  },
};

export default access;
