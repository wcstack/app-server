// What npm would have: packed, installed in an empty directory, and there the four files of README.md's "Start", in a real browser.
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url)),
  // (with a space in it, as the directories of many people have)
  dir = mkdtempSync(join(tmpdir(), "app server-")),
  PORT = "4390",
  site = `http://localhost:${PORT}/`,
  run = (cwd, command) => execSync(command, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

// (what npm says of it is not the same in each version)
run(root, `npm pack --ignore-scripts --pack-destination "${dir}"`);
const [filename] = readdirSync(dir);
run(dir, "npm init -y");
run(dir, "npm pkg set type=module");
run(dir, `npm install --no-audit --no-fund "./${filename}"`);
const names = [];
for (const [, code, name] of readFileSync(join(root, "README.md"), "utf8").replaceAll("\r\n", "\n").split("\n## ").find((part) => part.startsWith("Start\n")).matchAll(/```\w+\n((?:<!--|\/\/) ([\w.]+)(?: -->)?\n[^]*?)```/g)) {
  writeFileSync(join(dir, name), code);
  names.push(name);
}
assert.deepEqual(names, ["index.html", "state.js", "server.html", "access.js"]);
// the command makes the same four, and an app that runs where it is
assert.match(run(dir, "npx wcs-app-server new made"), /npm run dev/);
for (const name of names) assert.equal(readFileSync(join(dir, "made", name), "utf8").replaceAll("\r\n", "\n"), readFileSync(join(dir, name), "utf8"), name);
assert.match(run(join(dir, "made"), "npx wcs-app-server sql"), /CREATE TABLE task /);

/** The command as `npx` finds it; ended without a word, as Windows does. */
async function served(command, use, env = {}) {
  const child = spawn(process.execPath, [join(dir, "node_modules/@wcstack/app-server/dist/cli.js"), command], { cwd: dir, env: { ...process.env, PORT, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (t) => (said += t));
  try {
    for (let i = 0; !(await fetch(`${site}wcs-health`).catch(() => null))?.ok; i++) {
      if (i > 100 || child.exitCode !== null) throw new Error(`${command} did not start:\n${said}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    await use();
  } catch (e) {
    console.error(said);
    throw e;
  } finally {
    child.kill();
    for (let i = 0; i < 100 && (await fetch(`${site}wcs-health`).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 100));
  }
}
assert.match(run(dir, "npx wcs-app-server sql"), /CREATE TABLE task /);
// (`plain.test`: this machine under a name that is not localhost, as one of a LAN is to a browser)
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP plain.test 127.0.0.1", "--no-proxy-server"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
try {
  await served("dev", async () => {
    const [a, b] = [await browser.newPage(), await browser.newPage()];
    for (const p of [a, b]) await p.goto(site);
    await a.getByLabel("New task").fill("Milk");
    await a.getByRole("button").click();
    await b.getByText("Milk").waitFor();
    await b.getByRole("checkbox").check();
    await a.waitForFunction(() => document.querySelector("li input")?.checked);
    for (const name of ["server.html", "access.js", "data/tasks.db", "package.json"]) assert.equal((await fetch(site + name)).status, 404, name);
  });
  assert(existsSync(join(dir, "data/tasks.db")));
  await served("start", async () => {
    const html = await (await fetch(site)).text(),
      script = await fetch(new URL(/src="(\/wcs-client\.js\?v=[^"]+)"/.exec(html)[1], site), { headers: { "accept-encoding": "gzip, br" } });
    assert.match(html, /Milk/);
    assert.deepEqual([script.headers.get("content-encoding"), /immutable/.test(script.headers.get("cache-control"))], ["br", true]);
    // (compressed it is still the script: the page works with it)
    const page = await browser.newPage();
    await page.goto(site);
    await page.getByLabel("New task").fill("Eggs");
    await page.getByRole("button").click();
    await page.getByText("Eggs").waitFor();
  });
  // over plain HTTP the browser gives a page less (no `crypto.randomUUID`)
  const plain = `http://plain.test:${PORT}`;
  await served(
    "start",
    async () => {
      const page = await browser.newPage();
      await page.goto(plain);
      assert.equal(await page.evaluate(() => isSecureContext), false);
      await page.getByLabel("New task").fill("Bread");
      await page.getByRole("button").click();
      const kept = async () => (await (await browser.newPage()).goto(plain)).text();
      for (let i = 0; !(await kept()).includes("Bread"); i++) {
        assert(i < 25, "what was added over plain HTTP was not kept");
        await new Promise((r) => setTimeout(r, 200));
      }
    },
    { ORIGINS: plain },
  );
} finally {
  await browser.close();
}
rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`ok: ${filename} on ${process.platform}, Node.js ${process.versions.node}`);
