/** Node.js: node:http, and `ws` for the sockets. */
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type WebSocket, WebSocketServer } from "ws";
import type { App } from "../app.js";
import { FRAME } from "../base.js";
import { BEAT, HOST, PORT, untilEnd } from "../open.js";

/** `req` as a `Request`; null when it is none (a Host that is not one). */
function asRequest(req: IncomingMessage): Request | null {
  try {
    const headers = new Headers(),
      raw = req.rawHeaders;
    for (let i = 0; i < raw.length; i += 2) headers.append(raw[i]!, raw[i + 1]!);
    const reads = req.method === "GET" || req.method === "HEAD",
      path = req.url?.startsWith("/") ? req.url : "/",
      at = new URL(`http://${req.headers.host ?? "localhost"}`).origin;
    return new Request(at + path, { method: req.method, headers, ...(reads ? {} : { body: Readable.toWeb(req), duplex: "half" }) } as RequestInit);
  } catch {
    return null;
  }
}
async function answer(req: IncomingMessage, res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string | string[]> = Object.fromEntries(response.headers),
    cookies = response.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies;
  // (what is still being sent is not wanted: the connection ends with the answer)
  if (!req.complete && req.method !== "GET" && req.method !== "HEAD") headers.connection = "close";
  res.writeHead(response.status, headers);
  if (!response.body) return void res.end();
  try {
    await pipeline(Readable.fromWeb(response.body as any), res);
  } catch {
    // the reader left
  }
}
export async function run(app: App): Promise<void> {
  const server = http.createServer(async (req, res) => {
    const r = asRequest(req);
    if (!r) return void res.writeHead(400, { connection: "close" }).end();
    try {
      await answer(req, res, await app.serve(r));
    } catch (e) {
      console.error(e);
      res.destroy();
    }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: FRAME }),
    alive = new WeakSet<WebSocket>();
  server.on("upgrade", (req, socket, start) => {
    // (one that is gone before the answer must not end the server)
    socket.on("error", () => {});
    const r = asRequest(req);
    if (!r || new URL(r.url).pathname !== "/wcs-state" || !app.allowed(r))
      return void socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    sockets.handleUpgrade(req, socket, start, (ws) => {
      alive.add(ws);
      ws.on("pong", () => alive.add(ws));
      ws.on("error", () => {});
      app.connect(r, ws).catch((e) => console.error(e));
    });
  });
  setInterval(() => {
    for (const ws of sockets.clients) {
      if (!alive.delete(ws)) ws.terminate();
      else ws.ping();
    }
  }, BEAT).unref();
  // (longer than any load balancer keeps one: it is the one that ends it)
  server.keepAliveTimeout = 650_000;
  untilEnd(async () => {
    server.close();
    server.closeIdleConnections();
    await app.end();
  });
  await new Promise<void>((ok, no) => {
    server.once("error", no);
    server.listen(PORT, HOST, ok);
  });
}
