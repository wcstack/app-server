/** 保存先の試験: すべてを試すには長すぎる並びと、行が三つの表を、無作為に。法則は worlds.ts と room.ts。 */
import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chance } from "./chance.js";
import { type Make, run } from "./explore.js";
import { Room, roomsApp } from "./room.js";
import { quiet } from "./support.js";
import { Disk, Files2 } from "./worlds.js";

beforeEach(() => {
  quiet("info");
  quiet();
});
afterEach(() => void vi.restoreAllMocks());
const LONG = { timeout: 300_000 };
const holds = (make: Make, ops: readonly string[], runs: number): Promise<void> =>
  fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom(...ops), { maxLength: 16, size: "max" }), async (way) => {
      expect(await run(make, way)).toBeNull();
    }),
    chance(runs),
  );
it("表と文章のファイル", LONG, () =>
  holds(() => Disk.make(), Disk.OPS.flatMap((op) => (op.endsWith("1") ? ["1", "2", "3"].map((id) => op.replace("1", id)) : [op])), 100));
it("送られたファイル", LONG, () => holds(() => Files2.make(), Files2.OPS, 100));
it("Cloudflare の部屋", LONG, async () => {
  const end = roomsApp();
  try {
    await holds(() => Room.make(), Room.OPS, 200);
  } finally {
    end();
  }
});
