/** ページに渡すスクリプトと、それが話すサーバー。 */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { plainOf } from "../src/open.js";

const read = (path: string): any => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
it("ページとサーバーの wcstack は、いつも同じ版（client.js に入れた版で固定する）", () => {
  const { dependencies } = read("../package.json"),
    all = ["state", "sync", "server-lite"].map((n) => dependencies[`@wcstack/${n}`]);
  expect(all[0]).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/);
  expect(new Set(all).size).toBe(1);
  for (const n of ["state", "sync", "server-lite"]) expect(read(`../node_modules/@wcstack/${n}/package.json`).version).toBe(all[0]);
});
it("平文の HTTP の住所は、始まるときに知らせる。この機械だけのものと https は知らせない", () => {
  expect(plainOf(["http://localhost:3000", "http://127.0.0.1:3000", "http://127.0.10.3", "http://[::1]:3000", "http://my.app.localhost", "https://shop.example"])).toBe(null);
  expect(plainOf(["https://shop.example", "http://192.168.1.5:3000", "http://localhost.evil.example"])).toMatch(/^ORIGINS: http:\/\/192\.168\.1\.5:3000, http:\/\/localhost\.evil\.example: over plain HTTP/);
});
it("crypto.randomUUID の無いページ（平文の HTTP）には、同じものを足す", async () => {
  const proto = Object.getPrototypeOf(crypto),
    own = Object.getOwnPropertyDescriptor(proto, "randomUUID")!;
  try {
    delete proto.randomUUID;
    expect(crypto.randomUUID).toBeUndefined();
    await import("../src/plain-http.js");
    const all = Array.from({ length: 200 }, () => crypto.randomUUID());
    for (const id of all) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(all).size).toBe(200);
  } finally {
    Object.defineProperty(proto, "randomUUID", own);
  }
  // （ある所では、そのまま）
  vi.resetModules();
  const before = crypto.randomUUID;
  await import("../src/plain-http.js");
  expect(crypto.randomUUID).toBe(before);
});
