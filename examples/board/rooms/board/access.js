// Who may enter a board, and what they may do there. It is never sent to a browser.
import boards from "../../members.json" with { type: "json" };

const mine = ({ user, row }) => row.owner === user.id || "This is somebody else's";
const admin = ({ user }) => user.role === "admin" || "Only an admin may do this";

/** @satisfies {import("@wcstack/app-server").RoomAccess} */
const access = {
  // where, and as what: everyone on a board sees all of it
  room: (user, params) => {
    const name = params.get("room") ?? "";
    const board = Object.hasOwn(boards, name) && boards[name];
    return board && Object.hasOwn(board, user.id) ? { name, user: { ...user, role: board[user.id], board: name } } : null;
  },
  profile: (user) => ({ id: user.id, role: user.role, board: user.board }),
  shape: (t) => ({
    cards: t.list({ id: t.text(64), title: t.text(200), owner: t.text(64), done: t.flag() }, 2000),
    notice: t.text(200),
    files: t.list({ id: t.text(64), name: t.text(200), type: t.text(100), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(64)) }, 20),
  }),
  write: {
    "cards.*": { add: ({ user, next }) => next.owner === user.id, change: mine, remove: ({ user, row }) => user.role === "admin" || mine({ user, row }) },
    "cards.*.done": true,
    "cards.*.owner": false,
    notice: admin,
    // the rows are the files: `add` is an upload, `remove` a deletion
    "files.*": { add: true, remove: ({ user, row }) => user.role === "admin" || mine({ user, row }) },
  },
  commands: {
    clearDone: {
      allow: admin,
      run(state) {
        state.cards = state.cards.filter((c) => !c.done);
      },
    },
  },
};

export default access;
