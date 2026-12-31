/** What access.shape says of the fields of a list's rows, for those that keep the rows in columns. */
import type { Shape } from "@wcstack/state/hub";

/** `kinds`: what a value may be; "other" is a list or an object. */
export interface Field {
  kinds: string[];
  maybe: boolean;
}
type Said = Field & { of?: Record<string, unknown> };
const said = (...kinds: string[]): Said => ({ kinds, maybe: false });
const list = (of: any): Said => ({ ...said("other"), of: isSaid(of) ? of.of : of });
const isSaid = (v: any): v is Said => Array.isArray(v?.kinds);
/** The language of shapes, that answers with what was said. */
const t = {
  text: () => said("text"),
  number: () => said("number"),
  integer: () => said("integer"),
  id: () => said("text", "integer"),
  flag: () => said("flag"),
  oneOf: (...all: unknown[]) => said(...new Set(all.map((v) => (typeof v === "string" ? "text" : Number.isSafeInteger(v) ? "integer" : "number")))),
  maybe: (of: any): Said => ({ ...(isSaid(of) ? of : fields(of)), maybe: true }),
  list,
  table: list,
  fields,
};
function fields(of: Record<string, unknown>): Said {
  return { ...said("other"), of };
}
/** The fields of each row of the list at `path`. */
export function fieldsOf(shape: Shape, path: string): Map<string, Field> {
  // (`"user.items"` is a field of a field, too)
  const all = shape(t as any) as Record<string, any>,
    whole = Object.keys(all).find((p) => path === p || path.startsWith(`${p}.`));
  if (whole === undefined) return new Map();
  let at = all[whole];
  for (const s of path.slice(whole.length + 1).split(".").filter(Boolean)) at = (isSaid(at) ? at.of : at)?.[s];
  return new Map(Object.entries(at?.of ?? {}).map(([name, v]) => [name, isSaid(v) ? v : fields(v as object as Record<string, unknown>)]));
}
/** Leaves out of a body what the shape does not name, and looks at nothing else. The rest is still to go through the shape. */
export function named(shape: (types: any) => unknown): (body: unknown) => unknown {
  const pick = (v: any, said: any): unknown => {
    const of = isSaid(said) ? said.of : said;
    if (!of || typeof v !== "object" || v === null) return v;
    if (Array.isArray(v)) return v.map((x) => pick(x, said));
    return Object.fromEntries(Object.keys(of).flatMap((k) => (Object.hasOwn(v, k) ? [[k, pick(v[k], of[k])]] : [])));
  };
  const said = shape(t);
  return (body) => pick(body, said);
}
