// What holds for all pages and rooms. It is never sent to a browser.
import * as accounts from "./accounts.js";
import * as github from "./github.js";

const secure = process.env.ORIGINS?.includes("https:") ?? false;
// (`__Host-`: no other site, and no other name under this one's domain, can set it)
const PRE = secure ? "__Host-" : "";
/** @param {string} name @param {string} value @param {number} seconds */
const cookie = (name, value, seconds) => `${PRE}${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;
/** @param {Request} req @param {string} name */
const cookieOf = (req, name) => (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${PRE}${name}=`))?.slice(PRE.length + name.length + 1) ?? "";

/** @param {string} location @param {string[]} cookies */
function go(location, ...cookies) {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
}
/** Signed in: always with a new session, whatever the browser had before. @param {Request} req @param {string} account */
function enter(req, account, ...cookies) {
  accounts.end(cookieOf(req, "session"));
  const { token, seconds } = accounts.begin(account);
  return go("/", cookie("session", token, seconds), ...cookies);
}
/** The name and the password of a form; null: it is none, or too long to be one. @param {Request} req */
async function form(req) {
  // (a browser always says how long a form is)
  const length = Number(req.headers.get("content-length") ?? Number.NaN);
  if (req.method !== "POST" || !(length <= 10_000)) return null;
  const data = await req.formData().catch(() => null);
  return data && { name: String(data.get("name") ?? "").trim(), password: String(data.get("password") ?? "") };
}
/** @param {Request} req */
const back = (req) => `${process.env.ORIGINS?.split(",")[0]?.trim() ?? new URL(req.url).origin}/sign-in/github/back`;

/** @satisfies {import("@wcstack/app-server").SiteAccess} */
const app = {
  // who: each page, each room and each connection asks this
  authenticate: (req) => {
    const s = accounts.whose(cookieOf(req, "session"));
    return s && { user: { id: s.id, name: s.name }, expires: s.until };
  },
  signIn: "/sign-in",
  // the app's own addresses. What is not a GET comes from a page of this site only: the server sees to it.
  // (what went wrong is said by the page: the part after # shows its line, without a script)
  routes: {
    "/do/sign-up": async (req) => {
      const f = await form(req);
      if (!f) return new Response(null, { status: 400 });
      const r = await accounts.signUp(f.name, f.password);
      return "why" in r ? go(`/sign-up#${r.why}`) : enter(req, r.id);
    },
    "/do/sign-in": async (req) => {
      const f = await form(req);
      if (!f) return new Response(null, { status: 400 });
      const r = await accounts.check(f.name, f.password);
      return "why" in r ? go(`/sign-in#${r.why}`) : enter(req, r.id);
    },
    "/do/sign-in-github": (req) => {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      if (!github.ready) return go("/sign-in#github-off");
      const { to, kept } = github.ask(back(req));
      return go(to, cookie("github", kept, 600));
    },
    // (a GET from another site, as it has to be: what shows that it was asked for here is the cookie)
    "/sign-in/github/back": async (req) => {
      if (req.method !== "GET") return new Response(null, { status: 405 });
      const gone = cookie("github", "", 0);
      try {
        const { subject, name } = await github.answer(new URL(req.url).searchParams, cookieOf(req, "github"), back(req));
        return enter(req, accounts.from("github", subject, name), gone);
      } catch (e) {
        console.warn(`sign-in with GitHub: ${/** @type {Error} */ (e).message}`);
        return go("/sign-in#github", gone);
      }
    },
    // `all`: on every device
    "/do/sign-out": async (req, app) => {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const token = cookieOf(req, "session"),
        s = accounts.whose(token);
      if (s && new URL(req.url).searchParams.has("all")) accounts.endAll(s.id);
      else accounts.end(token);
      // (the pages that are open are let go at once)
      await app.recheck();
      return go("/sign-in", cookie("session", "", 0));
    },
  },
};

export default app;
