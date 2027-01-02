// access.js
export default {
  authenticate: () => ({ user: { id: "guest" } }),   // everybody, without a sign-in
  room: false,                                       // one list for all
  shape: (t) => ({ items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 1000) }),
  write: { "items.*": true },
};
