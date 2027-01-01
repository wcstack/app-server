/** ページ側のスクリプト（/wcs-client.js）の渡し方。 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { marked, optionsOf } from "../src/open.js";
import { endAll, files, INDEX, request, start } from "./support.js";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
});
const JS = "export const a = 1;\n".repeat(50),
  PAGE = INDEX.replace("</head>", `<script type="module" src="/wcs-client.js"></script></head>`);
function app(more = {}): { dir: string; client: string } {
  const dir = files({ "index.html": PAGE, "public/x.js": JS, ...more }),
    client = join(dir, "data/client.js");
  writeFileSync(client, JS);
  writeFileSync(`${client}.br`, brotliCompressSync(JS));
  writeFileSync(`${client}.gz`, gzipSync(JS));
  // (公開のファイルのそばに同じ名前で置かれたものは、その人のもの)
  writeFileSync(join(dir, "public/x.js.br"), "not it");
  return { dir, client };
}

it("読める形に圧縮したものを渡し、読めない人にはそのまま渡す", async () => {
  const { dir, client } = app(),
    a = await start(dir, optionsOf(dir, true, client)),
    get = async (path: string, accept?: string, more = {}) => {
      const r = await a.serve(request(path, "ann", { headers: { ...(accept ? { "accept-encoding": accept } : {}), ...more } }));
      return { how: r.headers.get("content-encoding"), body: Buffer.from(await r.arrayBuffer()), h: r.headers, status: r.status };
    };
  const br = await get("/wcs-client.js", "gzip, deflate, br, zstd"),
    gz = await get("/wcs-client.js", "gzip;q=1.0, br;q=0"),
    plain = await get("/wcs-client.js");
  expect([br.how, brotliDecompressSync(br.body).toString()]).toEqual(["br", JS]);
  expect([gz.how, gunzipSync(gz.body).toString()]).toEqual(["gzip", JS]);
  expect([plain.how, plain.body.toString()]).toEqual([null, JS]);
  for (const r of [br, gz, plain]) expect([r.h.get("vary"), r.h.get("content-length"), r.h.get("content-type")]).toEqual(["accept-encoding", String(r.body.length), "text/javascript; charset=utf-8"]);
  expect(new Set([br, gz, plain].map((r) => r.h.get("etag"))).size).toBe(3);
  expect((await get("/wcs-client.js", "br", { "if-none-match": br.h.get("etag") })).status).toBe(304);
  const own = await get("/x.js", "br");
  expect([own.how, own.h.get("vary"), own.body.toString()]).toEqual([null, null, JS]);
});
it("start のページは中身の印の付いた住所で頼み、その住所だけが長く残る", async () => {
  const { dir, client } = app();
  await start(dir);
  await endAll();
  const a = await createApp(optionsOf(dir, false, client));
  try {
    const html = await (await a.serve(request("/", "ann"))).text(),
      at = /src="(\/wcs-client\.js\?v=[\w-]{22})"/.exec(html)![1]!,
      kept = async (path: string) => (await a.serve(request(path, "ann"))).headers.get("cache-control");
    expect(await kept(at)).toBe("public, max-age=31536000, immutable");
    for (const other of ["/wcs-client.js", "/wcs-client.js?v=of-another-version", "/state.js"]) expect(await kept(other), other).toBe("no-cache");
  } finally {
    await a.end(0);
  }
});
it("印を付けるのは、そのスクリプトを頼む属性だけ。dev では付けない", async () => {
  const { dir, client } = app();
  expect(optionsOf(dir, true, client).index).toBe(PAGE);
  for (const same of [`<p>/wcs-client.js</p>`, `<script src="/wcs-client.js.map"></script>`, `<script src="https://cdn.example/wcs-client.js"></script>`]) expect(marked(same, client)).toBe(same);
  expect(marked(`<link rel="modulepreload" href='/wcs-client.js'>`, client)).toMatch(/href='\/wcs-client\.js\?v=[\w-]{22}'>/);
  expect(marked(PAGE, join(dir, "no-such-file.js"))).toBe(PAGE);
});
