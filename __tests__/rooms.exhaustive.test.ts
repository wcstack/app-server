/** Cloudflare の部屋の試験: 短い操作の並びを、すべて。 */
import { afterEach, beforeEach, expect, it } from "vitest";
import { DEPTH, explore } from "./explore.js";
import { Room, roomsApp } from "./room.js";

let end: () => void;
beforeEach(() => void (end = roomsApp()));
afterEach(() => end());
it("応えのあった変更は残り、休んでもつながりは切れず、起きれば聞き直して追いつく", { timeout: 1_200_000 }, async () => {
  const r = await explore(() => Room.make(), Room.OPS, DEPTH(3));
  expect(r.broken).toEqual({});
});
it("聞き直さないページを、最も短い並びで見つける", { timeout: 60_000 }, async () => {
  const r = await explore(() => Room.make(true), Room.OPS, 2);
  // （目覚ましが鳴って休んだあとの、最初の変更が届かない）
  expect(r.broken).toEqual({ "Told ann": expect.stringMatching(/^rest → a\+: /) });
});
