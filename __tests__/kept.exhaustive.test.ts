/** 保存先の試験: 短い操作の並びを、すべて。法則の説明は worlds.ts、やり方は docs/testing.ja.md。 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEPTH, explore } from "./explore.js";
import { quiet } from "./support.js";
import { Disk, Files2 } from "./worlds.js";

/** 壊れたもの: `text` の変更に、保存せずに応える。 */
class Forgets extends Disk {
  protected override async act(op: string): Promise<{ ok: boolean; reason?: string }> {
    const before = this.rows.get("1")?.text,
      r = await super.act(op);
    if (op === "a.text1" && before) this.db.prepare("UPDATE item SET text = ? WHERE id = '1'").run(before);
    return r;
  }
}
/** 壊れたもの: ほかのプログラムの書いた行が、開いたままのページに届かない。 */
class Silent extends Disk {
  protected override async act(op: string): Promise<{ ok: boolean; reason?: string }> {
    const r = await super.act(op);
    if (op === "x+1") this.pages[1]!.take = async () => {};
    return r;
  }
}

beforeEach(() => {
  quiet("info");
  quiet();
});
afterEach(() => void vi.restoreAllMocks());
const LONG = 1_200_000;

describe("表と文章のファイル", () => {
  it("応えのあった変更は保存され、ほかのプログラムの書いたものは失われず、どのページにも届く", { timeout: LONG }, async () => {
    const r = await explore(() => Disk.make(), Disk.OPS, DEPTH(2), 8);
    expect(r.broken).toEqual({});
  });
  it("壊れたものを、最も短い並びで見つける", { timeout: 60_000 }, async () => {
    expect((await explore(() => Forgets.make(), ["a+1", "a.text1", "x+1"], 2)).broken).toEqual({ Kept: expect.stringMatching(/^a\+1 → a\.text1: /) });
    expect((await explore(() => Silent.make(), ["a+1", "x+1"], 1)).broken).toEqual({ Told: expect.stringMatching(/^x\+1: Told: page 1/) });
  });
});
describe("送られたファイル", () => {
  it("一覧にあるものは読め、消えたものは読めない", { timeout: LONG }, async () => {
    const r = await explore(() => Files2.make(), Files2.OPS, DEPTH(3), 8);
    expect(r.broken).toEqual({});
  });
  it("数の限りを守らないものを、最も短い並びで見つける", { timeout: 60_000 }, async () => {
    expect((await explore(() => Files2.make(3), ["send", "remove"], 3, 4)).broken).toEqual({ Full: "send → send → send: Full: 3" });
  });
});
