/** 凍結する名前（docs/names.md）が、コードと同じであること。 */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { components as cloud } from "../src/components/cloudflare.js";
import { components } from "../src/components/index.js";
import { readMarkup } from "../src/markup.js";
import { fails } from "./support.js";

const text = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n"),
  words = (s: string): string[] => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]!),
  docs = ["docs/names.md", "docs/names.ja.md"];
/** タグ → 属性。 */
const listed = (doc: string): Record<string, string[]> =>
  Object.fromEntries([...text(doc).matchAll(/^\| `(wcs-server-[^`]+)` \| (.*) \|$/gm)].map((m) => [m[1], words(m[2]!).sort()]));

it.each(docs)("%s のタグと属性は、読まれるものと同じ", async (doc) => {
  const { "wcs-server-access": access, ...tags } = listed(doc);
  expect(tags).toEqual(Object.fromEntries(Object.entries(components).map(([tag, k]) => [tag, [...k.attributes].sort()])));
  // (Cloudflare だけの名前は無い)
  for (const [tag, k] of Object.entries(cloud)) if (typeof k !== "string") for (const a of k.attributes) expect(tags[tag], tag).toContain(a);
  const read = (attr: string): Promise<string> => fails(() => readMarkup(`<wcs-state src="./state.js"></wcs-state><wcs-server-access ${attr}></wcs-server-access>`, components)),
    unknown = await read(`src="./a.js" nothing="1"`);
  expect(unknown).toContain("nothing");
  for (const a of access!) expect(await read(`src="./a.js" ${a === "src" ? "" : `${a}="1"`}`), a).not.toBe(unknown.replace("nothing", a));
});
it("前の名前 url-env には、今の名前を答える", async () => {
  for (const tag of ["wcs-server-postgres", "wcs-server-session", "wcs-server-uploads"])
    expect(await fails(() => readMarkup(`<wcs-state src="./state.js"></wcs-state><wcs-server-access src="./a.js"></wcs-server-access><${tag} url-env="X" data-wcs="rows: a"></${tag}>`, cloud))).toMatch(/url-env>: since 0\.9 it is called database-env/);
});
it.each(docs)("%s の型、環境変数、コマンドは、あるものと同じ", (doc) => {
  const body = text(doc),
    exported = [...text("src/exports.ts").matchAll(/\{ ([^}]+) \}/g)].flatMap((m) => m[1]!.split(", ")).sort(),
    line = body.split("\n").find((l) => l.includes("`refuse`"))!;
  expect(words(line).sort()).toEqual(exported);
  const env = body.split("\n").find((l) => l.startsWith("`PORT`"))!,
    src = readdirSync(new URL("../src", import.meta.url), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => text(`src/${f.replaceAll("\\", "/")}`)).join(""),
    used = new Set([...[...src.matchAll(/process\.env\.([A-Z_]+)|number\("([A-Z_]+)"/g)].map((m) => m[1] ?? m[2]!), ...[...src.matchAll(/\{ ([A-Z_, ]+) \} = process\.env/g)].flatMap((m) => m[1]!.split(", "))]);
  expect(words(env).filter((n) => !n.includes("…")).sort()).toEqual([...used].sort());
  const commands = /wcs-app-server ([\w|]+)`/.exec(body)![1]!.split("|");
  for (const c of commands) expect(text("src/cli.ts")).toContain(`"${c}"`);
});
