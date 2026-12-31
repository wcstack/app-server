// The wcstack packages this one is built on are not on npm yet (they come with 5.5): this gets the commit named in wcstack.json and
// builds them into .wcstack/, where package.json finds them. Run it before `npm ci`. WCSTACK_REPO: another place to get it from.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)),
  into = `${root}.wcstack`,
  done = `${into}/built`,
  { commit } = JSON.parse(readFileSync(`${root}wcstack.json`, "utf8")),
  run = (cwd, program, ...args) => execFileSync(program, args, { cwd, stdio: ["ignore", "ignore", "inherit"] });
if (existsSync(done) && readFileSync(done, "utf8") === commit) process.exit(0);
mkdirSync(into, { recursive: true });
if (!existsSync(`${into}/.git`)) run(into, "git", "init", "-q");
run(into, "git", "fetch", "-q", "--depth", "1", process.env.WCSTACK_REPO ?? "https://github.com/wcstack/wcstack.git", commit);
run(into, "git", "checkout", "-qf", commit);
// (the state first: the others are built with it)
for (const name of ["state", "sync", "server-lite"]) {
  const dir = `${into}/packages/${name}`;
  run(dir, "npm", "ci", "--no-audit", "--no-fund");
  // (what npm has under this name is older than what is here)
  if (name === "server-lite") run(dir, "npm", "install", "--no-save", "--no-audit", "--no-fund", "../state");
  run(dir, "npm", "run", "build");
  // (as npm would have it: without what only its own tests need)
  run(dir, "npm", "pack", "--ignore-scripts", "--pack-destination", into);
  renameSync(`${into}/wcstack-${name}-${JSON.parse(readFileSync(`${dir}/package.json`, "utf8")).version}.tgz`, `${into}/${name}.tgz`);
}
writeFileSync(done, commit);
