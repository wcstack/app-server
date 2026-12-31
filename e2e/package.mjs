// What npm would have: packed, installed in an empty directory, and there the four files of README.md's "Start", in a real browser.
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const { filename } = JSON.parse(run(root, `npm pack --ignore-scripts --json --pack-destination "${dir}"`))[0];
run(dir, "npm init -y");
run(dir, "npm pkg set type=module");
run(dir, `npm install --no-audit --no-fund "./${filename}"`);
const names = [];
for (const [, code, name] of readFileSync(join(root, "README.md"), "utf8").replaceAll("\r\n", "\n").matchAll(/```\w+\n((?:<!--|\/\/) ([\w.]+)(?: -->)?\n[^]*?)```/g)) {
  writeFileSync(join(dir, name), code);
  names.push(name);
}
assert.deepEqual(names, ["index.html", "state.js", "server.html", "access.js"]);

/** The command as `npx` finds it; ended without a word, as Windows does. */
async function served(command, use) {
  const child = spawn(process.execPath, [join(dir, "node_modules/@wcstack/app-server/dist/cli.js"), command], { cwd: dir, env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "pipe"] });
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
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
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
    assert.match(await (await fetch(site)).text(), /Milk/);
  });
} finally {
  await browser.close();
}
rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`ok: ${filename} on ${process.platform}, Node.js ${process.versions.node}`);
