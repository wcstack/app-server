// What the types of an app say: `npm run typecheck` fails where one of these errors is missing.
import { expect, it } from "vitest";
import type { AppAccess, Data, defineState as Define } from "../src/exports.js";

const access = {
  authenticate: () => ({ user: { id: "ann" } }),
  room: false,
  shape: (t) => ({ items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 1000) }),
  write: { "items.*": true },
  receive: { posted: (t) => ({ title: t.text(200) }) },
} satisfies AppAccess;

// (as state.js has it: the function is the app's own, only its type is imported)
const defineState: typeof Define = (state) => state;

it("defineState は渡したものを返し、this と角かっこのパスに shape の型を付ける", () => {
  const state = {
    items: [] as Data<typeof access.shape>["items"],
    get "items.*.label"(): string {
      return "";
    },
  };
  expect(defineState(state)).toBe(state);

  defineState({
    items: [] as Data<typeof access.shape>["items"],
    get "items.*.label"(): string {
      // @ts-expect-error a flag is no string
      const wrong: string = this["items.*.done"];
      // @ts-expect-error there is no such field
      void this["items.*.titel"];
      return this["items.*.title"].trim() + wrong;
    },
    rename() {
      this["items.*.title"] = "Milk";
      // @ts-expect-error a title is a text
      this["items.*.title"] = 1;
      // @ts-expect-error no such key
      void this.itmes;
    },
  });
});
