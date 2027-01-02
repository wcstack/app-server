/**
 * Forms that work without a script: `<button name="wcs-command" value="addCard(title)">` in a `<form method="post">` asks for a command of
 * access.js, with the fields of the form that it names. The form is sent to its own page, which is then loaded anew.
 */
import { parseBindTextsForElement } from "@wcstack/state/parser";
import type { SyncAccess } from "@wcstack/sync";
import type { Put } from "./pages.js";

/** The name of the button, or of a hidden field. */
export const FIELD = "wcs-command";
/** What a form asks for. */
export interface Ask {
  /** As it is written. */
  text: string;
  /** Of which state of the page. */
  at: number;
  command: string;
  /** The fields, in the order of the command's arguments. */
  args: string[];
  /** A field of the form, and where in that state its text is: it is still there when the command was refused. */
  typed: [name: string, path: string][];
}
/** ... and with what was typed. */
export interface Asked {
  name: string;
  args: unknown[];
}

const attrsOf = (n: any): Record<string, string> => Object.fromEntries((n.attrs ?? []).map((a: any) => [a.name, a.value]));
/** All in `n`, what is in a <template> too. `form`: the form it is in. */
function* inForms(n: any, form: any = null, within = false): Generator<{ n: any; form: any; within: boolean }> {
  for (const c of [...(n.childNodes ?? []), ...(n.content?.childNodes ?? [])]) {
    if (!c.tagName) continue;
    const inside = within || n.tagName === "template";
    yield { n: c, form, within: inside };
    yield* inForms(c, c.tagName === "form" ? c : form, inside);
  }
}
export function formsOf(body: any, states: Put[], no: (why: string) => never): Map<string, Ask> {
  const all = [...inForms(body)],
    asks = new Map<string, Ask>();
  /** The state that a path of the page is in, and the path there. */
  const placeOf = (path: string): { at: number; rest: string } => {
    let at = states.findIndex((s) => s.mount === null),
      rest = path;
    for (const [i, { mount }] of states.entries()) if (mount !== null && path.startsWith(`${mount}.`) && path.length - mount.length - 1 < rest.length) [at, rest] = [i, path.slice(mount.length + 1)];
    return { at, rest };
  };
  for (const { n, form } of all) {
    const { name, value: text = "", "data-wcs": bound } = attrsOf(n);
    if (name !== FIELD) continue;
    const said = `<${n.tagName} name="${FIELD}" value="${text}">`,
      wrong = (why: string): never => no(`${said}: ${why}`),
      [, path, list = ""] = /^([\w-]+(?:\.[\w-]+)*)(?:\(\s*((?:[\w.-]+(?:\s*,\s*[\w.-]+)*)?)\s*\))?$/.exec(text) ?? wrong('a command and the fields it takes: value="addCard(title)"');
    if (bound && parseBindTextsForElement(bound).some((b) => b.propName === "value")) wrong("which command it is cannot be a binding");
    const { method, action } = form ? attrsOf(form) : wrong("it is in no <form>");
    if (method?.toLowerCase() !== "post") wrong('its form needs method="post"');
    if (action !== undefined) wrong("its form is sent to its own page, and has no action=");
    const { at, rest: command } = placeOf(path!);
    if (at < 0 || states[at]!.file !== null) wrong("commands are those of a room's access.js, and this is the page's own state");
    const args = list.split(",").map((a) => a.trim()).filter(Boolean),
      fields = all.filter((f) => f.form === form).map((f) => ({ ...f, a: attrsOf(f.n) })),
      typed: Ask["typed"] = [];
    for (const arg of args) {
      const its = fields.filter(({ a }) => a.name === arg || a.name?.startsWith(`${arg}.`));
      if (!its.length) wrong(`its form has no field name="${arg}"`);
      for (const { n, a, within } of its) {
        if (within || a["data-wcs"] === undefined || a.type === "hidden" || (n.tagName === "input" && ["checkbox", "radio", "file", "password"].includes(a.type!))) continue;
        for (const b of parseBindTextsForElement(a["data-wcs"])) {
          if (b.propName !== "value" || b.outFilters.length || b.inFilters.length) continue;
          const to = placeOf(b.statePathName);
          // (one of a row stays the row's)
          if (to.at === at && !/(^|\.)[\d*]/.test(to.rest)) typed.push([a.name!, to.rest]);
        }
      }
    }
    const first = asks.get(text);
    asks.set(text, { text, at, command, args, typed: [...(first?.typed ?? []), ...typed] });
  }
  return asks;
}

type Form = Pick<FormData, "get" | "getAll" | "has">;
/** What `t` of access.js makes of what a form has under a name. What is not right is given as it is: the boundary refuses it, and says why. */
type Reader = (form: Form, name: string) => unknown;
/** (a browser sends a line's end as two characters, and a script sees one) */
const text: Reader = (form, name) => {
  const v = form.get(name);
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n") : null;
};
const number = (): Reader => (form, name) => {
  const v = text(form, name) as string | null;
  return v?.trim() && Number.isFinite(+v) ? +v : v;
};
const reader = (of: any): Reader => (typeof of === "function" ? of : fields(of));
const fields =
  (of: Record<string, unknown>): Reader =>
  (form, name) =>
    Object.fromEntries(Object.entries(of).map(([k, v]) => [k, reader(v)(form, `${name}.${k}`)]));
const t = {
  text: () => text,
  id: () => text,
  number,
  integer: number,
  // (a box that is not ticked is not sent)
  flag: (): Reader => (form, name) => form.has(name) && form.get(name) !== "false",
  oneOf:
    (...values: unknown[]): Reader =>
    (form, name) => {
      const v = text(form, name);
      return values.find((x) => String(x) === v) ?? v;
    },
  maybe:
    (of: unknown): Reader =>
    (form, name) => (form.get(name) === "" ? null : reader(of)(form, name)),
  list:
    (of: unknown): Reader =>
    (form, name) =>
      form.getAll(name).map((v) => reader(of)({ get: () => v, getAll: () => [v], has: () => true }, name)),
  table: (): Reader => () => null,
  fields,
};
const readersOf = ({ commands }: SyncAccess, command: string): Reader[] => (((commands as any)[command].args?.(t) ?? []) as unknown[]).map(reader);
/** A mistake in a form is seen at the start. */
export function checked({ text, command, args }: Ask, access: SyncAccess): void {
  const wrong = (why: string): never => {
    throw new Error(`<… name="${FIELD}" value="${text}">: ${why}`);
  };
  if (!Object.hasOwn(access.commands ?? {}, command)) wrong(`"${command}" is not in commands of access.js`);
  const { length } = readersOf(access, command);
  if (length !== args.length) wrong(`"${command}" takes ${length}: name the field of each, value="${command}(…)"`);
}
export const askedOf = ({ command, args }: Ask, form: Form, access: SyncAccess): Asked => ({ name: command, args: readersOf(access, command).map((read, i) => read(form, args[i]!)) });
