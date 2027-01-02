// It is never sent to a browser.
/** @satisfies {import("@wcstack/app-server").RoomAccess} */
const access = {
  // each account has a room of its own: nobody else is ever in it
  mode: "single",
  profile: (user) => ({ id: user.id, name: user.name }),
  shape: (t) => ({ notes: t.list({ id: t.text(64), text: t.text(500) }, 1000) }),
  write: ["notes"],
  commands: {
    // (for a browser without a script)
    add: {
      args: (t) => [t.text(500)],
      allow: true,
      run(state, { args: [text], refuse }) {
        if (!String(text).trim()) refuse("A note needs a text");
        state.notes = state.notes.concat({ id: crypto.randomUUID(), text });
      },
    },
  },
};

export default access;
