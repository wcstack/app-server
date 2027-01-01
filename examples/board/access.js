// The server's side. It is never sent to a browser.
import { randomBytes } from "node:crypto";
import boards from "./members.json" with { type: "json" };

const people = new Set(Object.values(boards).flatMap((b) => Object.keys(b)));

// (a real app has its own accounts, asks for a password, and keeps its sessions in a table)
const sessions = new Map();
const keyOf = (req) => /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.get("cookie") ?? "")?.[1];
// (one for each agent: {"<token>":"ann"}. In a real app people make them, and take them back)
const agents = new Map(Object.entries(JSON.parse(process.env.AGENT_TOKENS ?? "{}")));
const redirect = (location, cookie) => new Response(null, { status: 303, headers: { location, "set-cookie": `${cookie}; Path=/; HttpOnly; SameSite=Lax` } });

const mine = ({ user, row }) => row.owner === user.id || "This is somebody else's";
const admin = ({ user }) => user.role === "admin" || "Only an admin may do this";

/** @satisfies {import("@wcstack/app-server").AppAccess} */
const access = {
  // who: the page's request and the connection's go through the same function
  authenticate: (req) => {
    // (an agent acts for somebody, and is known as an agent)
    const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (token) return agents.has(token) ? { user: { id: agents.get(token), agent: true } } : null;
    const id = sessions.get(keyOf(req));
    return id ? { user: { id } } : null;
  },
  // where, and as what: everyone on a board sees all of it
  room: (user, params) => {
    const name = params.get("board") ?? Object.keys(boards).find((b) => Object.hasOwn(boards[b], user.id)) ?? "";
    const board = Object.hasOwn(boards, name) && boards[name];
    return board && Object.hasOwn(board, user.id) ? { name, user: { ...user, role: board[user.id] } } : null;
  },
  profile: (user) => ({ id: user.id, role: user.role }),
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
    addCard: {
      args: (t) => [t.text(200)],
      returns: (t) => t.text(64),
      allow: true,
      run(state, { user, args: [title], refuse }) {
        if (!String(title).trim()) refuse("A card needs a title");
        const id = crypto.randomUUID();
        state.cards = state.cards.concat({ id, title, owner: user.id, done: false });
        return id;
      },
    },
    clearDone: {
      allow: ({ user }) => (user.agent ? "An agent may not do this: ask a person" : admin({ user })),
      run(state) {
        state.cards = state.cards.filter((c) => !c.done);
      },
    },
  },
  // what an agent finds at /mcp. The rules above hold for it, too
  mcp: {
    name: "board",
    about: "A board of cards that a team shares. People see every change at once.",
    read: { cards: "the cards (done: finished)", notice: "what the admin tells everybody" },
    commands: {
      addCard: { about: "Puts a new card on the board, and returns its id", args: ["title"] },
      clearDone: { about: "Removes all finished cards", effect: "destroys" },
    },
  },
  // the app's own addresses
  routes: {
    "/sign-in": async (req) => {
      const name = req.method === "POST" ? String((await req.formData()).get("name")) : "";
      if (!people.has(name)) return new Response("Nobody of this name", { status: 403 });
      const key = randomBytes(32).toString("base64url");
      sessions.set(key, name);
      return redirect("/", `session=${key}`);
    },
    "/sign-out": async (req, app) => {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      sessions.delete(keyOf(req));
      // (the pages that are open are let go at once)
      await app.recheck();
      return redirect("/sign-in.html", "session=; Max-Age=0");
    },
  },
};

export default access;
