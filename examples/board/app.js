// What holds for all pages and rooms. It is never sent to a browser.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import boards from "./members.json" with { type: "json" };

const people = new Set(Object.values(boards).flatMap((b) => Object.keys(b)));
const HOURS = 12;

// Who is signed in is in the cookie, signed: "ann.1798800000000.<id>.<signature>". So any server of the app knows, and nothing has to be kept.
// (a real app has its own accounts, and asks for a password)
function sign(text) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET is needed: 32 characters or more that nobody else knows");
  return createHmac("sha256", secret).update(text).digest("base64url");
}
function read(req) {
  const [, text = "", signature = ""] = /(?:^|;\s*)session=([\w-]+\.\d+\.[\w-]+)\.([\w-]+)/.exec(req.headers.get("cookie") ?? "") ?? [],
    [want, got] = [sign(text), signature].map((s) => Buffer.from(s));
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [name, until, id] = text.split(".");
  return people.has(name) && +until > Date.now() && !over.has(id) ? { name, until: +until, id } : null;
}
// Who signed out. A signed cookie is good until its time is over, whoever has it. This server at least does not take it any more: several
// servers, or Cloudflare, would need a place they all ask.
const over = new Map();

// (one for each agent: {"<token>":"ann"}. In a real app people make them, and take them back)
const agents = new Map(Object.entries(JSON.parse(process.env.AGENT_TOKENS ?? "{}")));

const redirect = (location, cookie) =>
  new Response(null, { status: 303, headers: { location, "set-cookie": `session=${cookie}; Path=/; HttpOnly; SameSite=Lax${process.env.ORIGINS?.includes("https:") ? "; Secure" : ""}` } });

/** @satisfies {import("@wcstack/app-server").SiteAccess} */
const app = {
  // who: each page, each room and each connection asks this
  authenticate: (req) => {
    // (an agent acts for somebody, and is known as an agent)
    const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (token) return agents.has(token) ? { user: { id: agents.get(token), agent: true } } : null;
    const s = read(req);
    return s ? { user: { id: s.name }, expires: s.until } : null;
  },
  signIn: "/sign-in.html",
  // the app's own addresses
  routes: {
    "/sign-in": async (req) => {
      const name = req.method === "POST" ? String((await req.formData()).get("name")) : "";
      if (!people.has(name)) return new Response("Nobody of this name", { status: 403 });
      const text = `${name}.${Date.now() + HOURS * 3_600_000}.${randomUUID()}`;
      return redirect("/", `${text}.${sign(text)}; Max-Age=${HOURS * 3600}`);
    },
    "/sign-out": async (req, app) => {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const s = read(req);
      for (const [id, until] of over) if (until < Date.now()) over.delete(id);
      if (s) over.set(s.id, s.until);
      // (the pages that are open are let go at once)
      await app.recheck();
      return redirect("/sign-in.html", "; Max-Age=0");
    },
  },
};

export default app;
