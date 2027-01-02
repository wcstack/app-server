/** pages/ と rooms/ のあるアプリの見本。 */
import { type Files, STATE } from "./support.js";

export const html = (body: string, title = "t"): string => `<!DOCTYPE html><html><head><title>${title}</title></head><body>${body}</body></html>`;
export const ofBoard = (room = "{board}"): string => html(`<wcs-state src="/rooms/board/state.js" room="${room}" enable-ssr></wcs-state><b data-wcs="textContent: title"></b><i data-wcs="textContent: sync.user.at"></i><ul><template data-wcs="for: items"><li data-wcs="textContent: .text"></li></template></ul>`);
export const APP = `const user = (req) => /user=(\\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];
export default {
  authenticate: (req) => (user(req) ? { user: { id: user(req) } } : null),
  signIn: "/sign-in",
  routes: { "/sign-out": async (req, app) => (await app.recheck(), new Response("out")) },
};`;
export const SHAPE = `shape: (t) => ({ title: t.text(50), items: t.list({ id: t.text(20), text: t.text(50), done: t.flag() }, 50) }), write: ["title", "items"]`;
export const BOARD = `export default { room: (user, params) => (params.get("room") === "closed" ? null : { name: params.get("room"), user: { ...user, role: user.id === "ann" ? "admin" : "guest" } }), profile: (u) => ({ id: u.id, role: u.role }), ${SHAPE} };`;
export const rules = (more = "", unsaved = "title"): string => `<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./access.js" unsaved="${unsaved}"></wcs-server-access>${more}`;
export const table = (name: string, how = 'room-column="room"', db = "app.db"): string => `<wcs-server-sqlite path="./data/${db}" table="${name}" ${how} columns="id text, text text, done boolean" data-wcs="rows: items"></wcs-server-sqlite>`;
/** 盤の部屋、自分だけの部屋、みんなで一つの部屋。 */
export const SITE: Files = {
  "server.html": null, "index.html": null, "state.js": null, "access.js": null,
  "app.js": APP,
  "rooms/board/server.html": rules(table("card") + `<wcs-server-uploads path="./data/{room}/files" url="/files" accept=".txt" data-wcs="files: files"></wcs-server-uploads>`),
  "rooms/board/state.js": STATE.replace('"items"]', '"items", "files"]').replace('{ items: "id" }', '{ items: "id", files: "id" }').replace("items: [],", "items: [], files: [],"),
  "rooms/board/access.js": BOARD.replace("50) }),", "50), files: t.list({ id: t.text(64), name: t.text(200), type: t.text(100), size: t.integer(0), at: t.integer(0), owner: t.maybe(t.text(64)) }, 20) }),").replace('write: ["title", "items"]', 'write: ["title", "items", "files"]'),
  "rooms/me/server.html": rules(table("mine")),
  "rooms/me/state.js": STATE,
  "rooms/me/access.js": `export default { mode: "single", ${SHAPE} };`,
  "rooms/all/server.html": rules(table("news", "")),
  "rooms/all/state.js": STATE,
  "rooms/all/access.js": `export default { authenticate: () => ({ user: { id: "anybody" } }), room: false, ${SHAPE} };`,
  "pages/index.html": html(`<wcs-state src="/rooms/me/state.js" enable-ssr></wcs-state><b data-wcs="textContent: title"></b>`, "home"),
  "pages/news/index.html": html(`<wcs-state src="/rooms/all/state.js" enable-ssr></wcs-state><b data-wcs="textContent: title"></b>`),
  "pages/sign-in/index.html": html("<p>plain</p>"),
  "pages/boards/first/index.html": ofBoard("first"),
  "pages/boards/[board]/index.html": ofBoard(),
  "pages/boards/[board]/print/index.html": ofBoard(),
  "pages/404.html": html("<p>nothing here</p>"),
};
