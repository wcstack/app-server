/** `wcs-app-server new`: 新しいアプリのフォルダー。 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { made } from "../src/new.js";
import { fails } from "./support.js";

const base = mkdtempSync(join(tmpdir(), "new app-")),
  examples = fileURLToPath(new URL("../examples/", import.meta.url)),
  // (ビルドが dist/templates/ に置くものの代わり)
  templates = join(base, "templates"),
  text = (...at: string[]): string => readFileSync(join(...at), "utf8");
for (const name of ["start", "todo", "notes", "board"]) {
  mkdirSync(join(templates, name, "pages"), { recursive: true });
  writeFileSync(join(templates, name, "pages/index.html"), name);
}
afterAll(() => rmSync(base, { recursive: true, force: true }));
const make = (at?: string, ...more: string[]): string[] => made(at && join(base, at), more, templates);

it("何も言わなければ始めの一つ、--like なら例の一つを写し、package.json と .gitignore を足す", () => {
  const said = make("My First App!");
  expect(said).toEqual([`${join(base, "My First App!")}: made. In it: npm install, and then npm run dev`]);
  const dir = join(base, "My First App!"),
    { version } = JSON.parse(text(examples, "../package.json"));
  expect(readdirSync(dir).sort()).toEqual([".gitignore", "package.json", "pages"]);
  expect(text(dir, "pages/index.html")).toBe("start");
  expect(JSON.parse(text(dir, "package.json"))).toEqual({ name: "my-first-app", version: "0.0.0", private: true, type: "module", scripts: { dev: "wcs-app-server dev", start: "wcs-app-server start" }, dependencies: { "@wcstack/app-server": `^${version}` } });
  expect(text(dir, ".gitignore")).toBe("node_modules/\ndata/\n");
  make("日本", "--like=notes");
  expect([text(base, "日本/pages/index.html"), JSON.parse(text(base, "日本/package.json")).name]).toEqual(["notes", "app"]);
});
it("始めるのに要る環境変数を言う", () => {
  expect(make("t", "--like", "todo")[1]).toContain("TODO_HOOK_TOKEN");
  expect(make("b", "--like", "board")[1]).toContain("SESSION_SECRET");
  expect(make("n", "--like", "notes")).toHaveLength(1);
});
it("何かあるフォルダーには触らない。作ったばかりのリポジトリーには作る", async () => {
  mkdirSync(join(base, "full"));
  writeFileSync(join(base, "full/x"), "mine");
  expect(await fails(() => make("full"))).toMatch(/there is something in it/);
  expect(readdirSync(join(base, "full"))).toEqual(["x"]);
  mkdirSync(join(base, "fresh/.git"), { recursive: true });
  make("fresh");
  expect(existsSync(join(base, "fresh/package.json"))).toBe(true);
});
it("分からない頼みには、書き方を答え、何も作らない", async () => {
  for (const more of [["--like"], ["--like", "nothing"], ["--like=start"], ["--like", "../x"], ["--unlike", "todo"], ["x"], ["--like", "todo", "x"]]) expect(await fails(() => make("no", ...more)), more.join(" ")).toBe("wcs-app-server new <dir> [--like board|notes|todo]");
  expect(await fails(() => made(undefined, [], templates))).toMatch(/^wcs-app-server new <dir>/);
  expect(await fails(() => made("--like", ["todo"], templates))).toMatch(/^wcs-app-server new <dir>/);
  expect(existsSync(join(base, "no"))).toBe(false);
});
it("始めの一つは、README の4つのファイルと同じ", () => {
  for (const readme of ["README.md", "README.ja.md"]) {
    const part = text(examples, "..", readme).replaceAll("\r\n", "\n").split("\n## ").find((p) => /^(?:Start|始める)\n/.test(p))!,
      files = [...part.matchAll(/```\w+\n((?:<!--|\/\/) ([\w.]+)(?: -->)?\n[^]*?)```/g)];
    expect(files.map((f) => f[2])).toEqual(["index.html", "state.js", "server.html", "access.js"]);
    // (日本語の README は、説明だけが日本語)
    const plain = (s: string): string => s.replace(/ *\/\/ .*$/gm, "").replaceAll("\r\n", "\n");
    for (const [, code, name] of files) expect(plain(text(examples, "start", name!)), name).toBe(plain(code!));
  }
  for (const name of ["todo", "board"]) expect(readdirSync(examples)).toContain(name);
});
