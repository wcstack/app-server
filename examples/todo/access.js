// The server's side. It is never sent to a browser.
/** @satisfies {import("@wcstack/app-server").AppAccess} */
const access = {
  // everyone, and one list for all
  authenticate: () => ({ user: { id: "guest" } }),
  room: false,
  // what can come in at all, and go out
  shape: (t) => ({
    items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 5000),
    cleanedAt: t.maybe(t.text(30)),
  }),
  // a shared path without a rule is read-only
  write: { "items.*": true },
  commands: { clearDone: true },
  // the body of the webhook
  receive: { posted: (t) => ({ title: t.text(200) }) },
};

export default access;
