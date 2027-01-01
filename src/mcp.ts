/**
 * The app as an MCP server, for agents: `mcp` of access.js names what they may read and which commands they may call, and says in words
 * what it is for. It gives nobody a right: who asks is found by `authenticate` and `room`, and a command goes where a page's goes
 * (the boundary, `allow`, the stores, the pages). There is no session: each request is looked at by itself.
 */
import type { StateHub } from "@wcstack/state/hub";
import type { SyncAccess, User, Visit } from "@wcstack/sync";
import { empty } from "./base.js";
import { bodyOf } from "./components/webhook.js";

export interface McpCommand {
  /** What it does, for the agent. */
  about: string;
  /** The names of what `args` of the command takes, in their order. */
  args?: string[];
  /** It changes nothing; or it takes away what cannot be brought back. Agents ask their user by this. */
  effect?: "reads" | "destroys";
}
export interface McpAccess {
  /** What the app is called, and what it is. */
  name?: string;
  about: string;
  /** Shared path → what it is. No other is read. */
  read?: Record<string, string>;
  /** Command of access.js → what it does. No other is called. */
  commands?: Record<string, string | McpCommand>;
}

type Schema = Record<string, unknown>;
/** What `t` says of a value, for who has to make one. `maybe`: it may be left out. */
class Said {
  constructor(
    readonly schema: Schema,
    readonly maybe = false,
    readonly of: Record<string, unknown> | null = null,
    readonly table = false,
  ) {}
}
const said = (v: any): Said => (v instanceof Said ? v : fields(v));
function fields(of: Record<string, unknown>): Said {
  const all = Object.entries(of).map(([k, v]) => [k, said(v)] as const);
  return new Said({ type: "object", properties: Object.fromEntries(all.map(([k, s]) => [k, s.schema])), required: all.filter(([, s]) => !s.maybe).map(([k]) => k), additionalProperties: false }, false, of);
}
const number =
  (type: string) =>
  (minimum?: number, maximum?: number): Said =>
    new Said({ type, ...(Number.isFinite(minimum) ? { minimum } : {}), ...(Number.isFinite(maximum) ? { maximum } : {}) });
const t = {
  text: (maxLength = 1000) => new Said({ type: "string", maxLength }),
  number: number("number"),
  integer: number("integer"),
  id: (maxLength = 64) => new Said({ type: ["string", "integer"], maxLength }),
  flag: () => new Said({ type: "boolean" }),
  oneOf: (...values: unknown[]) => new Said({ enum: values }),
  maybe: (of: unknown) => new Said({ anyOf: [said(of).schema, { type: "null" }] }, true, said(of).of),
  list: (of: unknown, maxItems = 1000) => new Said({ type: "array", items: said(of).schema, maxItems }),
  table: () => new Said({}, false, null, true),
  fields,
};

interface Tool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Schema; required: string[]; additionalProperties: false };
  annotations: Schema;
  run(args: Record<string, unknown>, hub: StateHub, user: User): unknown;
}
/** What the agent is told. Every other error is the server's own business. */
class Wrong extends Error {}
const tool = (name: string, description: string, properties: Schema, required: string[], effect: McpCommand["effect"], run: Tool["run"]): Tool => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  annotations: { readOnlyHint: effect === "reads", destructiveHint: effect === "destroys", openWorldHint: false },
  run,
});
const dig = (v: any, path: string): unknown => path.split(".").reduce((x, k) => x?.[k], v);

/** The tools, made at the start: what is misspelt there stops it. */
export function toolsOf(mcp: McpAccess, access: SyncAccess, state: any, file = "access"): Tool[] {
  const no = (why: string): never => {
      throw new Error(`${file}: mcp: ${why}`);
    },
    only = (what: string, v: object, names: string[]): void => {
      for (const k of Object.keys(v)) if (!names.includes(k)) no(`${what}"${k}" is not read here`);
    },
    text = (what: string, v: unknown): string => (typeof v === "string" && v.trim() ? v : no(`${what} says in words what it is, for the agent`));
  only("", mcp, ["name", "about", "read", "commands"]);
  text("about", mcp.about);
  // (by its cookie one browser is told from another, and an agent has none: each request would be another person's)
  if (access.mode === "single" && !access.authenticate) no(`with mode: "single" it needs authenticate: whose state it is`);
  const { read = {}, commands = {} } = mcp,
    shape = new Said({}, false, access.shape(t as any)),
    shared: string[] = [...(state.$remote?.paths ?? []), ...Object.keys(state.$remote?.windows ?? {})],
    paths = Object.keys(read),
    tools: Tool[] = [];
  for (const p of paths) {
    text(`read: "${p}"`, read[p]);
    const whole = Object.keys(shape.of!).find((k) => p === k || p.startsWith(`${k}.`)),
      rest = whole === undefined ? [] : p.slice(whole.length + 1).split(".").filter(Boolean),
      at = rest.reduce<Said | undefined>((s, k) => (s?.of && Object.hasOwn(s.of, k) ? said(s.of[k]) : undefined), whole === undefined ? undefined : said(shape.of![whole]));
    if (at?.table) no(`read: "${p}" is a table, and is never read whole. Let a command of access.js return the rows that are asked for`);
    if (!at || !shared.some((s) => s === p || p.startsWith(`${s}.`) || s.startsWith(`${p}.`))) no(`read: "${p}" is not a shared path. What the state works out is for a command of access.js to return`);
  }
  if (paths.length)
    tools.push(
      tool(
        "read",
        `What is there now. ${paths.map((p) => `${p}: ${read[p]}`).join(". ")}. "me" is who you act as.`,
        { only: { type: "array", items: { enum: paths }, description: "Only these; all when left out" } },
        [],
        "reads",
        ({ only: some = paths }, hub, user) => {
          if (!Array.isArray(some) || some.some((p) => !paths.includes(p))) throw new Wrong(`only: a list of: ${paths.join(", ")}`);
          const s = hub.session(user);
          try {
            // (what a page is sent when it opens)
            const got = s.open(crypto.randomUUID(), null) as { state: unknown; user: unknown };
            return { me: got.user, ...Object.fromEntries(some.map((p) => [p, dig(got.state, p) ?? null])) };
          } finally {
            s.close();
          }
        },
      ),
    );
  for (const [name, v] of Object.entries(commands)) {
    const its = `commands: "${name}"`;
    if (!Object.hasOwn(access.commands ?? {}, name)) no(`${its} is not in commands of access.js`);
    if (!/^[\w.-]{1,64}$/.test(name) || (name === "read" && paths.length)) no(`${its} cannot be the name of a tool`);
    const c = access.commands![name] as any,
      { about, args = [], effect }: McpCommand = typeof v === "string" ? { about: v } : (v ?? {}),
      types: Said[] = (c?.args?.(t) ?? []).map(said);
    if (typeof v === "object" && v) only(`${its}: `, v, ["about", "args", "effect"]);
    text(its, about);
    if (!Array.isArray(args) || types.length !== args.length || new Set(args).size !== args.length) no(`${its} takes ${types.length}: args gives each a name`);
    if (![undefined, "reads", "destroys"].includes(effect)) no(`${its}: effect is "reads" or "destroys"`);
    tools.push(
      tool(
        name,
        about,
        Object.fromEntries(args.map((a, i) => [a, types[i]!.schema])),
        args.filter((_, i) => !types[i]!.maybe),
        effect,
        async (given, hub, user) => {
          try {
            return (await hub.session(user).call(name, args.map((a) => (Object.hasOwn(given, a) ? given[a] : null)))) ?? { done: true };
          } catch (e: any) {
            // (the hub counts them, and the agent has names. What it says is for who asks, whatever went wrong)
            throw new Wrong(String(e.message).replace(/^args\.(\d+)/, (_, i) => args[i]!));
          }
        },
      ),
    );
  }
  if (!tools.length) no("read or commands: what an agent may use");
  return tools;
}

// --- the protocol: that of 2026-07-28, and those before it, which begin with a handshake ---
const NOW = "2026-07-28",
  BEFORE = ["2025-11-25", "2025-06-18", "2025-03-26"],
  VERSION = "io.modelcontextprotocol/protocolVersion";
/** A header's value, which may be written in another way when it is not ASCII. */
function plain(v: string | null): string | null {
  const b = /^=\?base64\?(.*)\?=$/.exec(v ?? "")?.[1];
  return b === undefined ? v : Buffer.from(b, "base64").toString();
}
const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
export interface Ways {
  /** Whether it comes from a page of this site. */
  own(req: Request): boolean;
  visit(req: Request): Promise<Visit>;
  use<R>(room: string | null, fn: (hub: StateHub) => R | Promise<R>): Promise<R>;
  /** The room is elsewhere. */
  away?(room: string | null, req: Request): Promise<Response>;
}
export function mcpOf(mcp: McpAccess, tools: Tool[], { own, visit, use, away }: Ways): (req: Request, asked?: Request) => Promise<Response> {
  const serverInfo = { name: mcp.name ?? "wcs-app", version: "1" },
    about = { capabilities: { tools: {} }, serverInfo, instructions: mcp.about },
    shown = tools.map(({ run: _, ...x }) => x);
  // (`asked`: with the room in its address, as the sync reads it)
  return async (req, asked = req) => {
    // (a browser says whose page asks, and a program says nothing. The cookie that another site's page brings lets nobody in)
    if (req.headers.has("origin") && !own(req)) return empty(403);
    if (req.method !== "POST") return empty(405, { allow: "POST" });
    const v = await visit(asked);
    if (v.status !== undefined) return empty(v.status, v.status === 401 ? { "www-authenticate": "Bearer" } : {});
    if (away) return away(v.room, req);
    const body = await bodyOf(req);
    if (body instanceof Response) return body;
    let m: any = null;
    try {
      m = JSON.parse(body.toString());
    } catch {
      // (it is no request, either)
    }
    const reply = (more: object, status = 200): Response => Response.json({ jsonrpc: "2.0", id: m?.id ?? null, ...more }, { status, headers: { "cache-control": "no-store" } }),
      fail = (code: number, message: string, status: number, data?: object): Response => reply({ error: { code, message, ...(data && { data }) } }, status);
    if (!isObject(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(-32600, "not a request", 400);
    if (m.id === undefined) return empty(202);
    const params = isObject(m.params) ? m.params : {},
      said = params._meta?.[VERSION],
      now = said !== undefined,
      version = said ?? req.headers.get("mcp-protocol-version") ?? BEFORE[0];
    if (m.method !== "initialize" && !(now ? version === NOW : BEFORE.includes(version))) return fail(-32022, "protocol version", 400, { supported: [NOW, ...BEFORE], requested: version });
    if (now)
      // (what stands before this server may have decided by them)
      for (const [h, is] of [["mcp-protocol-version", version], ["mcp-method", m.method], ...(m.method === "tools/call" ? [["mcp-name", params.name]] : [])])
        if (plain(req.headers.get(h)) !== is) return fail(-32020, `${h} is not what the body says`, 400);
    const give = (r: object, keeps = false): Response =>
      reply({ result: now ? { resultType: "complete", ...r, ...(keeps && { ttlMs: 60_000, cacheScope: "private" }), _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } } : r });
    switch (m.method) {
      case "initialize":
        return give({ protocolVersion: BEFORE.includes(params.protocolVersion) ? params.protocolVersion : BEFORE[0], ...about });
      case "server/discover":
        return give({ supportedVersions: [NOW], ...about }, true);
      case "ping":
        return give({});
      case "tools/list":
        return give({ tools: shown }, true);
      case "tools/call": {
        const one = tools.find((x) => x.name === params.name),
          args = params.arguments ?? {},
          says = (text: string, more = {}): Response => give({ content: [{ type: "text", text }], ...more });
        if (!one || !isObject(args)) return fail(-32602, one ? "arguments is an object" : "no such tool", now ? 400 : 200);
        const { properties, required } = one.inputSchema;
        try {
          for (const k of Object.keys(args)) if (!Object.hasOwn(properties, k)) throw new Wrong(`there is no "${k}", only: ${Object.keys(properties).join(", ") || "nothing"}`);
          for (const k of required) if (!Object.hasOwn(args, k)) throw new Wrong(`${k}: missing`);
          return says(JSON.stringify(await use(v.room, (hub) => one.run(args, hub, v.user))));
        } catch (e: any) {
          if (!(e instanceof Wrong)) console.error(e);
          return says(e instanceof Wrong ? e.message : "failed", { isError: true });
        }
      }
    }
    return fail(-32601, "no such method", now ? 404 : 200);
  };
}
