// The examples as their users have them: `wcs-app-server`, and a real browser. RUNTIMES=node,bun,deno (node); NODE_BIN, BUN and
// DENO name the programs; WRANGLER=… runs them in what Cloudflare runs, too; with DATABASE_URL (PostgreSQL) one app runs on several servers, too, and with S3_AT (an S3, see README) one keeps its files there; CHROMIUM a browser that is not Playwright's own. Run it after `npm run build`.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { chromium } from "playwright";
import { WebSocket } from "ws";

const root = fileURLToPath(new URL("..", import.meta.url)),
  cli = join(root, "dist/cli.js"),
  programs = { node: [process.env.NODE_BIN ?? process.execPath], bun: [process.env.BUN ?? "bun"], deno: [process.env.DENO ?? "deno", "run", "-A", "--node-modules-dir=manual"] },
  runtimes = (process.env.RUNTIMES ?? "node").split(",").filter(Boolean),
  base = mkdtempSync(join(tmpdir(), "app-server-e2e-")),
  nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, f, ms = 10_000) => {
  for (const end = Date.now() + ms; ; await nap(25)) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`not in time: ${what}`);
  }
};
/** What of GitHub a sign-in needs: who goes there is "octo", and comes back at once. */
const hub = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/login/oauth/authorize") {
    const q = url.searchParams;
    return res.writeHead(302, { location: `${q.get("redirect_uri")}?code=${q.get("code_challenge")}&state=${q.get("state")}` }).end();
  }
  let body = "";
  for await (const d of req) body += d;
  const f = new URLSearchParams(body),
    ok = url.pathname === "/user" ? req.headers.authorization === "Bearer T" : f.get("client_secret") === "S" && createHash("sha256").update(f.get("code_verifier")).digest("base64url") === f.get("code");
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(!ok ? { error: "bad" } : url.pathname === "/user" ? { id: 583231, login: "octo" } : { access_token: "T" }));
});
await new Promise((ok) => hub.listen(0, "127.0.0.1", ok));
const HUB = `http://127.0.0.1:${hub.address().port}`;
const SESSION_SECRET = "only for the test, and long enough";
/** Of the agent of a member of the board. */
const AGENT_TOKENS = '{"K3Y":"bob"}';
let port = +(process.env.PORT ?? 4300);

/** One example, in a directory of its own, on one runtime. */
class Server {
  constructor(runtime, example, env = {}, name = example) {
    this.runtime = runtime;
    this.dir = join(base, `${runtime}-${name}`);
    this.port = ++port;
    this.at = `http://localhost:${this.port}`;
    this.env = { ...process.env, PORT: String(this.port), CAGE: "outside", AGENT_TOKENS, ...env };
    cpSync(join(root, "examples", example), this.dir, { recursive: true, filter: (f) => !/\/data(\/|$)/.test(f) });
    symlinkSync(join(root, "node_modules"), join(this.dir, "node_modules"));
  }
  args(command) {
    const [, ...rest] = programs[this.runtime];
    return [...rest, cli, command, this.dir];
  }
  /** What it says, and the code it ends with. */
  run(command) {
    try {
      return { code: 0, said: execFileSync(programs[this.runtime][0], this.args(command), { env: this.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 }) };
    } catch (e) {
      return { code: e.status, said: `${e.stdout}${e.stderr}` };
    }
  }
  async start(command) {
    this.said = "";
    this.child = spawn(programs[this.runtime][0], this.args(command), { env: this.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    this.over = new Promise((ok) => this.child.once("exit", ok));
    for (const s of [this.child.stdout, this.child.stderr]) s.on("data", (d) => (this.said += d));
    await until(`${this.runtime} ${this.dir} to serve`, async () => {
      if (this.child.exitCode !== null) throw new Error(this.said);
      return (await fetch(`${this.at}/wcs-health`).catch(() => null))?.ok;
    });
  }
  /** As a cloud does it; or as Ctrl+C in a terminal, which every process of the group gets. */
  async stop(signal = "SIGTERM") {
    if (this.child && this.child.exitCode === null) process.kill(signal === "SIGINT" ? -this.child.pid : this.child.pid, signal);
    return this.over;
  }
}
/** One example as a Worker, in what Cloudflare runs. (Its state stays beside it, so it can be started anew.) */
class Cloud extends Server {
  constructor(example, env = {}, name = example) {
    super("cloudflare", example, {}, name);
    this.vars = { ORIGINS: this.at, AGENT_TOKENS, ...env };
    // (as npm would have it: the app finds the package by its name)
    rmSync(join(this.dir, "node_modules"));
    mkdirSync(join(this.dir, "node_modules/@wcstack"), { recursive: true });
    symlinkSync(root, join(this.dir, "node_modules/@wcstack/app-server"));
  }
  async start() {
    this.said = "";
    this.said = execFileSync(process.execPath, [cli, "worker", this.dir], { encoding: "utf8" });
    const dir = join(this.dir, "worker");
    writeFileSync(join(dir, ".dev.vars"), Object.entries(this.vars).map(([k, v]) => `${k}=${v}\n`).join(""));
    this.child = spawn(process.env.WRANGLER, ["dev", "--port", this.port, "--ip", "127.0.0.1", "--inspector-port", "0"], {
      cwd: dir,
      env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    this.over = new Promise((ok) => this.child.once("exit", ok));
    for (const s of [this.child.stdout, this.child.stderr]) s.on("data", (d) => (this.said += d));
    await until(
      `cloudflare ${this.dir} to serve`,
      async () => {
        if (this.child.exitCode !== null) throw new Error(this.said);
        return (await fetch(`${this.at}/wcs-health`).catch(() => null))?.ok;
      },
      40_000,
    );
  }
  async stop() {
    if (this.child && this.child.exitCode === null) process.kill(-this.child.pid, "SIGTERM");
    await this.over;
    return 0;
  }
}
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
/** A page, as a person has it: what goes wrong in it fails the run. */
async function person(server, path = "/", context) {
  context ??= await browser.newContext();
  const page = await context.newPage(),
    wrong = [];
  page.on("pageerror", (e) => wrong.push(e.message));
  page.on("console", (m) => m.type() === "error" && !m.location().url.endsWith("/favicon.ico") && wrong.push(m.text()));
  await page.goto(server.at + path);
  return { page, context, wrong, text: (s) => page.locator(s).allTextContents(), live: () => until(`${path} to be connected`, async () => (await page.locator("#sync").textContent()) === "live") };
}
/** One page with three rooms: two that may be entered, one that may not. Gives what went wrong in it. */
async function desk(server, ann, bob) {
  const page = await bob.context.newPage(),
    meanwhile = `meanwhile ${Date.now()}`,
    wrong = [];
  page.on("pageerror", (e) => wrong.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.location().url) && wrong.push(m.text()));
  const text = (s) => page.locator(s).textContent(),
    titles = (s) => page.locator(`${s} .title`).allTextContents();
  // (what is done to a connection on its way)
  let red = null,
    cut = false;
  await page.routeWebSocket(/room=red/, (ws) => {
    if (cut) return ws.close({ code: 4500 });
    ws.connectToServer();
    red = ws;
  });
  // what the server drew is on the screen before there is any script, and is taken over as it is
  let go;
  const held = new Promise((ok) => (go = ok));
  await page.route(/wcs-client\.js/, async (r) => (await held, r.continue()));
  await page.goto(`${server.at}/desk`, { waitUntil: "commit" });
  await page.locator("#red li").first().waitFor();
  const before = await titles("#red");
  assert.ok(before.includes("from an agent"));
  assert.equal(await text("#red-notice"), "from ann");
  assert.equal(await text("#blue-sync"), "refused");
  assert.equal(await text("#left"), String(before.length));
  assert.equal(await page.locator("#memo").getAttribute("value"), "for bob");
  await page.evaluate(() => document.querySelectorAll("li, .title, #red-notice, #left").forEach((e) => (e.drawn = true)));
  go();
  await until("the rooms of the desk", async () => (await text("#red-sync")) === "live" && (await text("#mine-sync")) === "live" && (await text("#blue-sync")) === "refused");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("li, .title, #red-notice, #left")].every((e) => e.drawn)), true);
  assert.deepEqual(await titles("#red"), before);
  // what is done in a room reaches it, and nobody else
  await page.fill("#draft", "from the desk");
  await page.click("#add");
  await until("the card of the desk", async () => (await values(ann.page, "input.title")).includes("from the desk"));
  await until("the count of the page", async () => (await text("#left")) === String(before.length + 1));
  assert.equal(await page.locator("#blue li").count(), 0);
  // (the page's own state)
  await page.click("#hide");
  assert.equal(await text("#hide"), "Show those done, too");
  // one connection is cut: the other goes on, and what was said meanwhile is there when it is back
  cut = true;
  await red.close({ code: 4500 });
  await until("red to be cut", async () => (await text("#red-sync")) !== "live");
  await page.fill("#memo", "while red is away");
  await page.locator("#memo").blur();
  await until("the memo of the desk", async () => (await values(bob.page, "#memo"))[0] === "while red is away");
  assert.equal(await text("#mine-sync"), "live");
  await ann.page.fill("#draft", meanwhile);
  await ann.page.click("#add");
  await nap(300);
  assert.equal((await titles("#red")).includes(meanwhile), false);
  cut = false;
  await until("red to be back", async () => (await text("#red-sync")) === "live" && (await titles("#red")).includes(meanwhile), 20_000);
  await page.close();
  return wrong.filter((w) => !/WebSocket/.test(w));
}
/** A browser without scripts: it reads, and it writes. */
async function plainly({ page }, ann) {
  await page.fill("#draft", "without a script");
  await page.press("#draft", "Enter");
  await page.waitForLoadState();
  assert.match(page.url(), /\/boards\/red\?from=here$/);
  assert.ok((await values(page, "input.title")).includes("without a script"));
  await until("the card of the form", async () => (await values(ann.page, "input.title")).includes("without a script"));
  await page.fill("#draft", "  ");
  await page.click("#add");
  await page.locator("#error", { hasText: "A card needs a title" }).waitFor();
  assert.equal((await values(page, "#draft"))[0], "  ");
  // (and so that the rest finds the board as it was)
  await ann.page.locator("#cards li", { has: ann.page.locator("input.title") }).last().locator("button").click();
  await until("no such card", async () => !(await values(ann.page, "input.title")).includes("without a script"));
}
/** A page that is drawn ahead does not connect before somebody looks at it. */
async function ahead(server, { context }) {
  const page = await context.newPage();
  let connections = 0;
  page.on("websocket", () => connections++);
  await page.addInitScript(() => Object.defineProperty(document, "prerendering", { configurable: true, get: () => !window.looked }));
  await page.goto(`${server.at}/boards/red`);
  await nap(300);
  assert.equal(connections, 0);
  await page.evaluate(() => {
    window.looked = true;
    document.dispatchEvent(new Event("prerenderingchange"));
  });
  await until("the page to be connected", async () => (await page.locator("#sync").textContent()) === "live");
  await page.close();
}
/** A file that comes in two halves. */
function sending(server) {
  let ok;
  const begun = new Promise((r) => (ok = r)),
    all = Buffer.from('--x\r\nContent-Disposition: form-data; name="file"; filename="late.txt"\r\n\r\nlate\r\n--x--\r\n');
  const answer = (async () => {
    const cookie = (await fetch(`${server.at}/sign-in`, { method: "POST", redirect: "manual", body: new URLSearchParams({ name: "ann" }), headers: { origin: server.at } })).headers.get("set-cookie").split(";")[0];
    return new Promise((done, no) => {
      const req = http.request(`${server.at}/rooms/board/red/files`, { method: "POST", headers: { cookie, origin: server.at, "content-type": "multipart/form-data; boundary=x", "content-length": all.length } }, (res) => done(res.resume().statusCode));
      req.on("error", no);
      req.write(all.subarray(0, 50));
      setTimeout(ok, 200);
      setTimeout(() => req.end(all.subarray(50)), 700);
    });
  })();
  return { begun, answer };
}
const values = (page, s) => page.locator(s).evaluateAll((all) => all.map((e) => e.value));

const apps = {
  async todo(server) {
    // `start` changes no table: it says what is missing, and ends
    if (server.runtime !== "cloudflare") {
      const no = server.run("start");
      assert.notEqual(no.code, 0);
      assert.match(no.said, /CREATE TABLE/);
    }
    await server.start("dev");
    const a = await person(server),
      b = await person(server);
    await a.live();
    await b.live();
    await a.page.fill("#draft", "milk");
    await a.page.click("#add");
    await until("the other page to have it", async () => (await values(b.page, "input.title"))[0] === "milk");
    await b.page.locator("li input[type=checkbox]").check();
    await until("the count", async () => (await a.text("#left"))[0] === "0");
    // a webhook reaches the open pages
    const hook = await fetch(`${server.at}/hooks/todo`, { method: "POST", body: '{"title":"from outside"}', headers: { authorization: "Bearer T0KEN" } });
    assert.equal(hook.status, 204);
    await until("what came from outside", async () => (await values(a.page, "input.title")).includes("from outside"));
    // more at once than any page says: the connection ends, and nobody else notices
    const big = new WebSocket(`ws://localhost:${server.port}/wcs-state`, { origin: server.at });
    big.on("open", () => big.send("x".repeat(2 << 20)));
    big.on("error", () => {});
    assert.equal(await new Promise((ok) => big.once("close", ok)), 1009);
    // the server goes away and comes back, now with `start`: the pages go on by themselves
    assert.equal(await server.stop(), 0);
    await until("to see that it is away", async () => (await a.text("#sync"))[0] !== "live");
    await a.page.fill("#draft", "while away");
    await a.page.click("#add");
    await server.start("start");
    await until("what was written meanwhile", async () => (await values(b.page, "input.title")).includes("while away"), 20_000);
    // drawn by the server: without a script it is all there
    const plain = await person(server, "/", await browser.newContext({ javaScriptEnabled: false }));
    assert.equal(await plain.page.locator("li").count(), 3);
    // (the failed attempts to connect are the browser's own to tell)
    return [a, b].flatMap((p) => p.wrong).filter((w) => !/WebSocket|ERR_CONNECTION/.test(w));
  },
  async board(server) {
    await server.start("dev");
    const enter = async (name) => {
      const p = await person(server);
      assert.match(p.page.url(), /sign-in\.html$/);
      await p.page.fill("[name=name]", name);
      await p.page.click("button");
      await p.live();
      // (what only they may see, and their boards)
      await p.page.locator("#boards a").click();
      await p.page.waitForURL(/\/boards\/\w+$/);
      await p.live();
      return p;
    };
    const ann = await enter("ann"),
      bob = await enter("bob"),
      cho = await enter("cho");
    await bob.page.fill("#draft", "bob's");
    await bob.page.click("#add");
    await until("the card", async () => (await values(ann.page, "input.title"))[0] === "bob's");
    // what bob may not do is not done, and bob is told why
    await bob.page.fill("#notice", "from bob");
    await bob.page.locator("#notice").blur();
    await until("the reason", async () => /Only an admin/.test((await bob.text("#error"))[0]));
    await until("the notice to be as it was", async () => (await values(bob.page, "#notice"))[0] === "");
    await ann.page.fill("#notice", "from ann");
    await ann.page.locator("#notice").blur();
    await until("the notice", async () => (await values(bob.page, "#notice"))[0] === "from ann");
    // a file: sent, listed for both, read, removed
    await bob.page.setInputFiles("#file", { name: "日本.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await until("the file", async () => (await ann.text("#files a"))[0] === "日本.txt");
    const href = await ann.page.locator("#files a").getAttribute("href"),
      read = await ann.context.request.get(server.at + href);
    assert.equal(await read.text(), "hello");
    assert.equal((await cho.context.request.get(server.at + href)).status(), 403);
    // the board is in the address: so it is in a file's, as the server draws it, and once the page is live
    for (const javaScriptEnabled of [false, true]) {
      const there = await person(server, "/sign-in.html", await browser.newContext({ javaScriptEnabled }));
      await there.page.fill("[name=name]", "ann");
      await there.page.click("button");
      await there.page.goto(`${server.at}/boards/red?from=here`);
      if (javaScriptEnabled) await there.live();
      assert.equal(await there.page.locator("#files a").getAttribute("href"), href);
      assert.equal(await there.page.locator("#name").textContent(), "red");
      assert.equal(await there.page.title(), "Board red");
      if (!javaScriptEnabled) await plainly(there, ann);
      // (one form is refused on purpose)
      assert.deepEqual(there.wrong.filter((w) => !/status of 422/.test(w)), []);
    }
    await bob.page.setInputFiles("#file", { name: "x.png", mimeType: "image/png", buffer: Buffer.from("not one") });
    await until("the refusal", async () => (await bob.text("#problem"))[0] === "type");
    await ann.page.locator("#files button").click();
    await until("no file", async () => !(await bob.page.locator("#files li").count()));
    // an agent, with the token it was given: what it does is on the pages, and the rules hold for it
    const agent = async (name, args = {}) => {
      const r = await fetch(`${server.at}/mcp?kind=board&room=red`, { method: "POST", headers: { authorization: "Bearer K3Y" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      return (await r.json()).result.content[0].text;
    };
    await agent("addCard", { title: "from an agent" });
    await until("the agent's card", async () => (await values(ann.page, "input.title")).includes("from an agent"));
    assert.match(await agent("clearDone"), /ask a person/);
    assert.equal(JSON.parse(await agent("read")).cards.length, 2);
    // the other board has nothing of it
    assert.equal(await cho.page.locator("#cards li").count(), 0);
    const no = await cho.context.request.get(`${server.at}/boards/red`);
    assert.equal(no.status(), 403);
    // the memo is the user's own, on each page they have open
    await bob.page.goto(server.at);
    await bob.live();
    const second = await person(server, "/", bob.context);
    await second.live();
    await bob.page.fill("#memo", "for bob");
    await bob.page.locator("#memo").blur();
    await until("the memo", async () => (await values(second.page, "#memo"))[0] === "for bob");
    await cho.page.goto(server.at);
    assert.equal((await values(cho.page, "#memo"))[0], "");
    const missing = await cho.context.request.get(`${server.at}/boards`);
    assert.equal(missing.status(), 404);
    assert.match(await missing.text(), /There is no such page/);
    // what is being written is still there after a look at another page; and the head goes on with the state
    await ann.page.fill("#draft", "half a ca");
    await ann.page.click("#desk");
    await ann.page.waitForURL(/\/desk$/);
    await ann.page.goBack();
    await ann.live();
    assert.equal((await values(ann.page, "#draft"))[0], "half a ca");
    await bob.page.goto(`${server.at}/boards/red`);
    await bob.live();
    await ann.page.fill("#notice", "in the head");
    await ann.page.locator("#notice").blur();
    await until("the head", async () => (await bob.page.locator("meta[name=description]").getAttribute("content")) === "in the head");
    await ann.page.fill("#notice", "from ann");
    await ann.page.locator("#notice").blur();
    await ahead(server, bob);
    await bob.page.goto(server.at);
    await bob.live();
    const more = await desk(server, ann, bob);
    await ann.page.click("form button");
    await ann.page.waitForURL(/sign-in\.html$/);
    const wrong = [...[ann, bob, cho].flatMap((p) => p.wrong).filter((w) => !/status of 415/.test(w)), ...more];
    // for the app's users a page has the parts of the script that it uses (at Cloudflare it was so all along)
    if (!(server instanceof Cloud)) {
      await Promise.all([ann, bob, cho].map((p) => p.page.close()));
      assert.equal(await server.stop(), 0);
      await server.start("start");
    }
    const [dan, eve] = [await enter("ann"), await enter("bob")];
    await still(server, dan);
    // (the memo as it was)
    await eve.page.goto(server.at);
    await eve.live();
    await eve.page.fill("#memo", "for bob");
    await eve.page.locator("#memo").blur();
    await until("the memo to be kept", async () => (await (await eve.context.request.get(server.at)).text()).includes("for bob"));
    wrong.push(...(await desk(server, dan, eve)), ...dan.wrong, ...eve.wrong);
    return wrong;
  },
  async notes(server) {
    await server.start("dev");
    const enter = async (path, name, password, context) => {
      const p = await person(server, path, context);
      await p.page.fill("[name=name]", name);
      await p.page.fill("[name=password]", password);
      await p.page.click("#enter");
      return p;
    };
    const ann = await enter("/sign-up", "Ann", "correct horse battery");
    await ann.live();
    assert.equal((await ann.text("#me"))[0], "Ann");
    await ann.page.fill("#draft", "milk");
    await ann.page.click("#add");
    await until("the note", async () => (await values(ann.page, "#notes input"))[0] === "milk");
    // wrong, and then right, in another browser: without a script
    const there = await enter("/sign-in", "ann", "wrong horse battery", await browser.newContext({ javaScriptEnabled: false }));
    assert.equal(await there.page.locator("#wrong").isVisible(), true);
    assert.equal(await there.page.locator("#busy").isVisible(), false);
    await there.page.fill("[name=name]", "ann");
    await there.page.fill("[name=password]", "correct horse battery");
    await there.page.click("#enter");
    assert.equal((await there.text("#me"))[0], "Ann");
    await there.page.fill("#draft", "bread");
    await there.page.click("#add");
    await until("the note of the other browser", async () => (await values(ann.page, "#notes input"))[1] === "bread");
    // somebody with an account elsewhere: twice the same here, and no one else's notes
    for (const n of [0, 1]) {
      const octo = await person(server, "/sign-in");
      await octo.page.click("#with-github");
      await octo.page.waitForURL(`${server.at}/`);
      await octo.live();
      assert.equal((await octo.text("#me"))[0], "octo");
      assert.equal(await octo.page.locator("#notes li").count(), n);
      await octo.page.fill("#draft", "mine");
      await octo.page.click("#add");
      await nap(300);
      assert.deepEqual(octo.wrong, []);
      await octo.page.close();
    }
    // out on every device: the page that is open there is let go at once
    await there.page.click("#out-all");
    await there.page.waitForURL(/\/sign-in$/);
    await until("the other page to be let go", async () => (await ann.text("#sync"))[0] === "signed-out");
    await ann.page.goto(server.at);
    assert.match(ann.page.url(), /\/sign-in$/);
    return [...ann.wrong.filter((w) => !/WebSocket/.test(w)), ...there.wrong];
  },
  async cart(server) {
    await server.start("dev");
    const a = await person(server),
      b = await person(server);
    await a.live();
    await b.live();
    await a.page.locator("#products button").first().click();
    await until("the cart", async () => (await a.page.locator("#items li").count()) === 1);
    const second = await person(server, "/", a.context);
    await second.live();
    assert.equal(await second.page.locator("#items li").count(), 1);
    assert.equal(await b.page.locator("#items li").count(), 0);
    const total = +(await a.text("#total"))[0];
    assert.ok(total > 0);
    await a.page.fill("#code", "WRONG");
    await a.page.click("#use");
    await until("the refusal", async () => /no such coupon/.test((await a.text("#problem"))[0]));
    await a.page.fill("#code", "S3CRET-COUPON");
    await a.page.click("#use");
    await until("the discount", async () => (await a.text("#discount"))[0] === "10");
    assert.ok(!(await a.page.content()).includes("S3CRET-COUPON"));
    await a.page.click("#order");
    await until("the order in both pages", async () => (await second.page.locator("#orders li").count()) === 1 && !(await second.page.locator("#items li").count()));
    await server.stop();
    await server.start("start");
    const again = await person(server, "/", a.context);
    await again.live();
    assert.equal(await again.page.locator("#orders li").count(), 1);
    return [a, b, second, again].flatMap((p) => p.wrong).filter((w) => !/WebSocket|ERR_CONNECTION/.test(w));
  },
};
const only = process.env.APPS?.split(",") ?? Object.keys(apps);
let failed = 0;
/** A schema of its own in the database: its address, and what the end of it takes. */
async function database(name) {
  const at = new URL(process.env.DATABASE_URL);
  at.searchParams.set("options", `-c search_path=${name}`);
  const db = new pg.Client(at.href);
  await db.connect();
  await db.query(`CREATE SCHEMA ${name}`);
  return {
    db,
    url: at.href,
    async end() {
      await db.query(`DROP SCHEMA ${name} CASCADE`);
      await db.end();
    },
  };
}
const change = (dir, ...pairs) => {
  const file = join(dir, "server.html");
  let html = readFileSync(file, "utf8");
  for (const [from, to] of pairs) {
    assert.ok(html.includes(from), from);
    html = html.replaceAll(from, to);
  }
  writeFileSync(file, html);
};
/** A page that says connect="no": what there is when it is drawn, and neither a connection nor the script for one. */
async function still(server, who) {
  const p = await who.context.newPage(),
    wrong = [],
    asked = [];
  let sockets = 0;
  p.on("pageerror", (e) => wrong.push(String(e)));
  p.on("console", (m) => m.type() === "error" && wrong.push(m.text()));
  p.on("request", (r) => asked.push(new URL(r.url()).pathname));
  p.on("websocket", () => sockets++);
  await p.goto(`${server.at}/boards/red`);
  await p.click("#print");
  await p.waitForURL(/\/boards\/red\/print$/);
  asked.length = sockets = 0;
  await p.reload();
  await p.waitForLoadState("networkidle");
  assert.equal(await p.textContent("#sync"), "drawn");
  assert.equal(await p.textContent("h1"), "Board red");
  assert.equal(await p.textContent("#notice"), "from ann");
  assert((await p.locator("#cards .title").allTextContents()).includes("from an agent"));
  // (the page is alive: its state is there)
  assert.equal(await p.evaluate(() => document.querySelector("wcs-state").connectedCallbackPromise.then(() => "up")), "up");
  assert.equal(sockets, 0);
  assert(asked.some((a) => a.startsWith("/wcs-client/")), "the script is in parts");
  assert.deepEqual(asked.filter((a) => /remote/.test(a)), []);
  assert.deepEqual(wrong, []);
  await p.close();
}
/** The board with its list of files in PostgreSQL, and the files in a bucket. */
async function bucket(runtime) {
  const { url, end } = await database(`e2e_${process.pid}_${runtime}`),
    server = new Server(runtime, "board", { SESSION_SECRET, DATABASE_URL: url, FILES_BUCKET: `s3://bucket/e2e/${process.pid}/${runtime}?region=us-east-1&endpoint=${process.env.S3_AT}` }, "bucket"),
    from = Date.now();
  try {
    change(join(server.dir, "rooms/board"), ['src="./access.js"', 'src="./access.js" instances="one"'], ['path="./data/{room}/files"', 'bucket-env="FILES_BUCKET" database-env="DATABASE_URL" table="file"']);
    assert.deepEqual(await apps.board(server), []);
    assert.equal(await server.stop(), 0);
    assert.doesNotMatch(server.said, /Error|postgres(ql)?:|s3:/);
    console.log(`ok   ${runtime} board with a bucket ${Date.now() - from} ms`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${runtime} board with a bucket: ${e.stack}\n${server.said ?? ""}`);
    await server.stop();
  } finally {
    await end();
  }
}
/** The cart with its two tags on PostgreSQL, on three servers at once: one browser has a page of each. */
async function many() {
  const { db, url, end } = await database(`e2e_${process.pid}`),
    from = Date.now(),
    servers = [0, 1, 2].map((i) => new Server(runtimes[i % runtimes.length], "cart", { COUPON: "", DATABASE_URL: url }, `cart-${i}`));
  try {
    for (const { dir } of servers) change(dir, ['path="./data/session.db"', 'database-env="DATABASE_URL" table="cart_session"'], ["wcs-server-sqlite", "wcs-server-postgres"], ['path="./data/orders.db"', 'database-env="DATABASE_URL"']);
    // the tables are the user's to make: `start` says what is missing, `sql` prints it
    const no = servers[0].run("start");
    assert.notEqual(no.code, 0);
    assert.match(no.said, /CREATE TABLE "cart_session"/);
    await db.query(servers[1].run("sql").said);
    await Promise.all(servers.map((s) => s.start("start")));
    const context = await browser.newContext(),
      pages = [];
    // (one after another: the first answer has the cookie)
    for (const s of servers) pages.push(await person(s, "/", context));
    await Promise.all(pages.map((p) => p.live()));
    const all = (what, selector, n) => until(what, async () => (await Promise.all(pages.map((p) => p.page.locator(selector).count()))).every((c) => c === n));
    for (const [i, p] of pages.entries()) await p.page.locator("#products button").nth(i % 2).click();
    await all("what was put in on each server", "#items li", 2);
    await pages[1].page.click("#order");
    await all("the order on all", "#orders li", 1);
    await all("the empty cart", "#items li", 0);
    // the database drops every connection
    await db.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'wcstack'");
    await pages[2].page.locator("#products button").first().click();
    await until("a change after that", async () => {
      if (await pages[2].page.locator("#items li").count()) return true;
      await pages[2].page.locator("#products button").first().click();
      await nap(300);
    });
    await all("... on all", "#items li", 1);
    // one server goes, and comes back to what the others did meanwhile
    assert.equal(await servers[0].stop(), 0);
    await pages[1].page.click("#order");
    await until("the second order", async () => (await pages[2].page.locator("#orders li").count()) === 2);
    await servers[0].start("start");
    await until("the first page to have it", async () => (await pages[0].page.locator("#orders li").count()) === 2, 20_000);
    assert.deepEqual(pages.flatMap((p) => p.wrong).filter((w) => !/WebSocket|ERR_CONNECTION/.test(w)), []);
    assert.deepEqual(await Promise.all(servers.map((s) => s.stop())), [0, 0, 0]);
    for (const s of servers) assert.doesNotMatch(s.said, /postgres(ql)?:/);
    console.log(`ok   ${servers.map((s) => s.runtime)} on one database ${Date.now() - from} ms`);
  } catch (e) {
    failed++;
    console.log(`FAIL several servers: ${e.stack}\n${servers.map((s) => s.said ?? "").join("---\n")}`);
    await Promise.all(servers.map((s) => s.stop()));
  } finally {
    await end();
  }
}
/** They as Workers. (notes has its accounts in a file, which there is none of) */
async function cloud(name) {
  const env = { todo: { TODO_HOOK_TOKEN: "T0KEN" }, cart: { COUPON: "S3CRET-COUPON", QUIET: "1000" }, board: { SESSION_SECRET } }[name],
    server = new Cloud(name, env),
    from = Date.now();
  try {
    if (name === "board") change(join(server.dir, "rooms/board"), ['path="./data/{room}/files"', 'bucket-env="FILES"']);
    assert.deepEqual(await apps[name](server), []);
    if (name === "cart") await asleep(server);
    await server.stop();
    assert.doesNotMatch(server.said, /Uncaught|\[ERROR\]|worker\/index\.js:/);
    console.log(`ok   cloudflare ${name} ${Date.now() - from} ms`);
  } catch (e) {
    failed++;
    console.log(`FAIL cloudflare ${name}: ${e.stack}\n${server.said ?? ""}`);
    await server.stop();
  }
}
/** A room goes to sleep while its pages stay connected, and goes on when somebody says something. */
async function asleep(server) {
  const a = await person(server),
    links = [];
  // (the connection of the first load is there before the counting starts)
  await a.live();
  a.page.on("websocket", (w) => links.push(w));
  await a.page.reload();
  await a.live();
  const b = await person(server, "/", a.context);
  await b.live();
  // (it sleeps after one second; the platform takes it out of memory ten seconds later)
  await nap(13_000);
  assert.equal(links.length, 1);
  assert.equal(links[0].isClosed(), false);
  assert.equal((await a.text("#sync"))[0], "live");
  await b.page.locator("#products button").first().click();
  await until("what was put in after the sleep", async () => (await a.page.locator("#items li").count()) === 1);
  // (on the connection it had; and a command is done, too, when it is the first thing that is said)
  await nap(13_000);
  await a.page.click("#order");
  await until("the order after the sleep", async () => (await b.page.locator("#orders li").count()) === 1 && !(await b.page.locator("#items li").count()));
  assert.equal(links.length, 1);
  // (and from one that says it and goes)
  await nap(13_000);
  await a.page.locator("#products button").first().click();
  await a.page.close();
  await until("what was put in by who has left", async () => (await b.page.locator("#items li").count()) === 1);
}
/** The clock of a room that sleeps, with nobody there. */
async function clock() {
  const server = new Cloud("todo", { TODO_HOOK_TOKEN: "T0KEN", QUIET: "1000" }, "clock"),
    from = Date.now();
  try {
    change(server.dir, ['at="03:00"', 'every="16000"']);
    await server.start();
    const a = await person(server);
    await a.live();
    await a.page.fill("#draft", "milk");
    await a.page.click("#add");
    await a.page.locator("li input[type=checkbox]").check();
    await until("the count", async () => (await a.text("#left"))[0] === "0");
    await a.page.close();
    await nap(19_000);
    const b = await person(server, "/", await browser.newContext({ javaScriptEnabled: false }));
    assert.equal(await b.page.locator("li").count(), 0);
    await server.stop();
    console.log(`ok   cloudflare clock ${Date.now() - from} ms`);
  } catch (e) {
    failed++;
    console.log(`FAIL cloudflare clock: ${e.stack}\n${server.said ?? ""}`);
    await server.stop();
  }
}
const one = async (runtime, name) => {
  const server = new Server(runtime, name, { TODO_HOOK_TOKEN: "T0KEN", COUPON: "S3CRET-COUPON", SESSION_SECRET, GITHUB_ID: "I", GITHUB_SECRET: "S", GITHUB_AT: HUB, GITHUB_API: HUB }),
    from = Date.now();
  try {
    assert.deepEqual(await apps[name](server), []);
    // what is under way when it is told to end is done
    const slow = name === "board" && sending(server);
    if (slow) await slow.begun;
    const over = server.stop("SIGINT");
    if (slow) assert.equal(await slow.answer, 201);
    assert.equal(await over, 0);
    assert.doesNotMatch(server.said, /Error/);
    console.log(`ok   ${runtime} ${name} ${Date.now() - from} ms`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${runtime} ${name}: ${e.stack}\n${server.said ?? ""}`);
    await server.stop();
  }
};
try {
  await Promise.all([...(process.env.WRANGLER ? [...only.filter((n) => n !== "notes").map(cloud), ...(only.includes("todo") ? [clock()] : [])] : []), ...runtimes.flatMap((r) => only.map((n) => one(r, n))), ...(process.env.DATABASE_URL ? [many(), ...(process.env.S3_AT ? runtimes.map(bucket) : [])] : [])]);
} finally {
  await browser.close();
  hub.close();
  rmSync(base, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
