/** `wcs-app-server new <dir>`: an app to begin with, a copy of one of the examples. */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const own = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
/** What an example does not start without. */
const NEEDS: Record<string, string> = {
  todo: "TODO_HOOK_TOKEN, a word of your own (who sends to the webhook has to know it)",
  board: "SESSION_SECRET, 32 characters or more that nobody else knows",
};
/** Gives what there is to say. `templates`: where build-templates.mjs puts them. */
export function made(at: string | undefined, more: readonly string[] = [], templates = own("./templates/")): string[] {
  const all = readdirSync(templates).filter((n) => n !== "start").sort(),
    usage = `wcs-app-server new <dir> [--like ${all.join("|")}]`;
  let like = "start";
  if (more.length) {
    const said = more.length === 1 && more[0]!.startsWith("--like=") ? more[0]!.slice(7) : more.length === 2 && more[0] === "--like" ? more[1]! : null;
    if (said === null || !all.includes(said)) throw new Error(usage);
    like = said;
  }
  if (!at || at.startsWith("-")) throw new Error(usage);
  const dir = resolve(at);
  // (a repository that was just made is as good as empty)
  if (existsSync(dir) && readdirSync(dir).some((n) => n !== ".git")) throw new Error(`${dir}: there is something in it. Nothing was changed`);
  mkdirSync(dir, { recursive: true });
  cpSync(join(templates, like), dir, { recursive: true });
  const { version } = JSON.parse(readFileSync(own("../package.json"), "utf8")),
    name = basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name, version: "0.0.0", private: true, type: "module", scripts: { dev: "wcs-app-server dev", start: "wcs-app-server start" }, dependencies: { "@wcstack/app-server": `^${version}` } }, null, 2)}\n`,
  );
  writeFileSync(join(dir, ".gitignore"), "node_modules/\ndata/\n");
  return [`${dir}: made. In it: npm install, and then npm run dev`, ...(NEEDS[like] ? [`It needs an environment variable: ${NEEDS[like]}`] : [])];
}
