/**
 * Object storage by its own HTTP interface: Amazon S3 (and what speaks like it), Google Cloud Storage and Azure Blob Storage. Who asks is
 * the server's own identity where the cloud gives it one, so that no key has to be kept anywhere.
 */
import { createHash, createHmac } from "node:crypto";
import { NAME } from "../base.js";
import { percent } from "./names.js";

type No = (why: string) => never;
export interface Bucket {
  /** What the name of each object begins with. */
  prefix: string;
  put(key: string, body: Uint8Array): Promise<void>;
  /** null: there is none. */
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> | null } | null>;
  del(key: string): Promise<void>;
}
type Call = (method: Method, key: string, body?: Uint8Array) => Promise<{ url: string; method?: string; headers: Record<string, string> }>;
type Method = "GET" | "PUT" | "DELETE";

const env = (name: string): string | undefined => process.env[name] || undefined;
const pathOf = (key: string): string => key.split("/").map(percent).join("/");
/** What nobody should ever see as a page, even where a bucket was made public by mistake. */
const PLAIN = "application/octet-stream";
/** How long an answer may take (ms). The content of a file may take longer, once it has begun. */
export const patience = { bucket: 20_000, identity: 5000 };

/** A key or a token that ends: another is asked for some minutes before. */
function renewed<T extends { ends: number }>(ask: () => Promise<T>): () => Promise<T> {
  let now: T | undefined, coming: Promise<T> | undefined;
  return async () => {
    if (now && now.ends - Date.now() > 120_000) return now;
    coming ??= ask()
      .then((v) => (now = v))
      .finally(() => (coming = undefined));
    try {
      return await coming;
    } catch (e) {
      // (while the old one still holds, a service that does not answer is no trouble)
      if (now && now.ends > Date.now()) return now;
      throw e;
    }
  };
}
/** `text`: null when it is a file, which is not read yet. (An address may have a secret in it: it is in no message.) */
async function answer(what: string, url: string, init: RequestInit, timeout: number, file = false): Promise<{ r: Response; text: string | null }> {
  const stop = new AbortController(),
    timer = setTimeout(() => stop.abort(), timeout);
  try {
    const r = await fetch(url, { ...init, signal: stop.signal, redirect: "manual" });
    return { r, text: file && r.ok ? null : await r.text() };
  } catch (e: any) {
    throw new Error(`${what}: ${stop.signal.aborted ? "no answer" : (e.cause?.code ?? "it cannot be reached")}`);
  } finally {
    clearTimeout(timer);
  }
}
async function identity(what: string, url: string, headers: Record<string, string>): Promise<any> {
  const { r, text } = await answer(what, url, { headers }, patience.identity);
  if (!r.ok) throw new Error(`${what}: ${r.status}`);
  try {
    return JSON.parse(text!);
  } catch {
    // (its message has a part of the text, which may be the token)
    throw new Error(`${what}: not JSON`);
  }
}
/** Asked again when the storage says that it is busy, or nothing at all. */
function store(kind: string, prefix: string, call: Call): Bucket {
  const ask = async (method: Method, key: string, body?: Uint8Array): Promise<Response> => {
    for (let n = 0; ; n++) {
      let status = 0,
        why: unknown;
      try {
        const how = await call(method, key, body),
          { r, text } = await answer(kind, how.url, { method: how.method ?? method, headers: how.headers, ...(body ? { body: body as BodyInit } : {}) }, patience.bucket, method === "GET");
        status = r.status;
        if (r.ok || (status === 404 && !body)) return r;
        const code = /<Code>([\w.]+)<\/Code>/.exec(text!.slice(0, 2000))?.[1];
        why = new Error(`${kind}: ${method} ${status}${code ? ` ${code}` : ""}`);
      } catch (e) {
        why = e;
      }
      if (n === 2 || (status && status < 500 && status !== 429 && status !== 408)) throw why;
      await new Promise((ok) => setTimeout(ok, 200 * 3 ** n * (0.5 + Math.random())));
    }
  };
  return {
    prefix,
    async put(key, body) {
      await ask("PUT", key, body);
    },
    async get(key) {
      const r = await ask("GET", key);
      return r.ok ? { size: +(r.headers.get("content-length") ?? Number.NaN), body: r.body } : null;
    },
    async del(key) {
      await ask("DELETE", key);
    },
  };
}

const hash = (v: string | Uint8Array): string => createHash("sha256").update(v).digest("hex");
const sign = (key: string | Uint8Array, v: string): Buffer => createHmac("sha256", key).update(v).digest();
/** `s3://bucket/prefix?region=…`, and `&endpoint=https://…` for R2, MinIO and others. */
function s3(at: URL, prefix: string, no: No): Bucket {
  const bucket = at.hostname,
    region = at.searchParams.get("region") ?? env("AWS_REGION") ?? env("AWS_DEFAULT_REGION") ?? no("region= (or AWS_REGION)"),
    given = at.searchParams.get("endpoint"),
    other = given && secure(given, no);
  // (a name with a dot has no certificate of its own)
  const base = other ? `${other.origin}${other.pathname.replace(/\/+$/, "")}/${bucket}` : bucket.includes(".") ? `https://s3.${region}.amazonaws.com/${bucket}` : `https://${bucket}.s3.${region}.amazonaws.com`;
  const keys = renewed(async () => {
    const id = env("AWS_ACCESS_KEY_ID"),
      secret = env("AWS_SECRET_ACCESS_KEY");
    if (id && secret) return { id, secret, token: env("AWS_SESSION_TOKEN"), ends: Number.POSITIVE_INFINITY };
    // (the role of an ECS task)
    const near = env("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"),
      pass = env("AWS_CONTAINER_AUTHORIZATION_TOKEN"),
      full = near ? `http://169.254.170.2${near}` : env("AWS_CONTAINER_CREDENTIALS_FULL_URI");
    if (!full) throw new Error("S3: no AWS_ACCESS_KEY_ID with its AWS_SECRET_ACCESS_KEY, and no role of an ECS task");
    const k = await identity("the task's role", near ? full : secure(full, no).href, pass ? { authorization: pass } : {});
    return { id: k.AccessKeyId as string, secret: k.SecretAccessKey as string, token: k.Token as string | undefined, ends: Date.parse(k.Expiration) };
  });
  return store("S3", prefix, async (method, key, body) => {
    const k = await keys(),
      url = new URL(`${base}/${pathOf(key)}`),
      time = new Date().toISOString().replace(/[-:]|\.\d+/g, ""),
      day = time.slice(0, 8),
      sum = hash(body ?? "");
    const headers: Record<string, string> = {
      "x-amz-content-sha256": sum,
      "x-amz-date": time,
      ...(k.token ? { "x-amz-security-token": k.token } : {}),
      ...(body ? { "content-type": PLAIN } : {}),
    };
    const signed: Record<string, string> = { ...headers, host: url.host },
      names = Object.keys(signed).sort(),
      scope = `${day}/${region}/s3/aws4_request`,
      asked = [method, url.pathname, "", ...names.map((n) => `${n}:${signed[n]}`), "", names.join(";"), sum].join("\n"),
      mac = sign([region, "s3", "aws4_request"].reduce<Buffer>(sign, sign(`AWS4${k.secret}`, day)), `AWS4-HMAC-SHA256\n${time}\n${scope}\n${hash(asked)}`).toString("hex");
    return { url: url.href, headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${k.id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${mac}` } };
  });
}
/** `gs://bucket/prefix`, as the service account of Cloud Run. */
function gcs(at: URL, prefix: string, no: No): Bucket {
  const host = env("STORAGE_EMULATOR_HOST"),
    base = host ? secure(host.includes("://") ? host : `http://${host}`, no).origin : "https://storage.googleapis.com",
    bucket = percent(at.hostname);
  const token = renewed(async () => {
    const t = await identity("the service account", `http://${env("GCE_METADATA_HOST") ?? "metadata.google.internal"}/computeMetadata/v1/instance/service-accounts/default/token`, { "metadata-flavor": "Google" });
    return { is: t.access_token as string, ends: Date.now() + t.expires_in * 1000 };
  });
  return store("Cloud Storage", prefix, async (method, key, body) => ({
    ...(body ? { method: "POST" } : {}),
    url: body ? `${base}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${percent(key)}` : `${base}/storage/v1/b/${bucket}/o/${percent(key)}${method === "GET" ? "?alt=media" : ""}`,
    headers: { authorization: `Bearer ${(await token()).is}`, ...(body ? { "content-type": PLAIN } : {}) },
  }));
}
/** `https://account.blob.core.windows.net/container/prefix`, as the app's managed identity (AZURE_CLIENT_ID: which one); or with a SAS in the address. */
function azure(container: string, sas: string, prefix: string): Bucket {
  const token = renewed(async () => {
    const from = env("IDENTITY_ENDPOINT"),
      client = env("AZURE_CLIENT_ID");
    if (!from) throw new Error("Blob Storage: this app has no managed identity, and the address no SAS");
    const u = new URL(from);
    u.searchParams.set("resource", "https://storage.azure.com/");
    u.searchParams.set("api-version", "2019-08-01");
    if (client) u.searchParams.set("client_id", client);
    const t = await identity("the managed identity", u.href, { "x-identity-header": env("IDENTITY_HEADER") ?? "" });
    return { is: t.access_token as string, ends: /^\d+$/.test(t.expires_on) ? t.expires_on * 1000 : Date.parse(t.expires_on) };
  });
  return store("Blob Storage", prefix, async (_method, key, body) => ({
    url: `${container}/${pathOf(key)}${sas}`,
    headers: { "x-ms-version": "2023-11-03", "x-ms-date": new Date().toUTCString(), ...(sas ? {} : { authorization: `Bearer ${(await token()).is}` }), ...(body ? { "x-ms-blob-type": "BlockBlob", "content-type": PLAIN } : {}) },
  }));
}

/** (a key or a token goes there: not in the clear, unless it is this very computer) */
function secure(text: string, no: No): URL {
  if (!URL.canParse(text)) return no("the address in it is none");
  const u = new URL(text);
  return u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname)) ? u : no("https:// only");
}
/** The bucket whose address the variable `name` has. What it says is in no message: there may be a key in it. */
export function bucketOf(name: string | undefined, wrong: No): Bucket {
  if (!name || !NAME.test(name)) return wrong("bucket-env= is the name of a variable, which has the bucket's address");
  const no: No = (why) => wrong(`${name}: ${why}`),
    is = "s3://bucket, gs://bucket or https://account.blob.core.windows.net/container",
    text = env(name) ?? no("the environment has none");
  if (!URL.canParse(text)) no(is);
  const at = new URL(text),
    names = at.pathname.split("/").filter(Boolean);
  const under = (all: string[]): string => (all.every((n) => /^[\w.-]+$/.test(n) && !/^\.+$/.test(n)) ? all.map((n) => `${n}/`).join("") : no("a prefix of letters, digits, . _ - and /"));
  if (at.protocol === "s3:" || at.protocol === "gs:") {
    if (!at.hostname) no(is);
    return (at.protocol === "s3:" ? s3 : gcs)(at, under(names), no);
  }
  secure(text, no);
  // (the emulator has the account in the path)
  const own = at.protocol === "http:" ? 2 : 1;
  if (names.length < own || (own === 1 && !/\.blob\.(core|storage)\./.test(at.hostname))) no(is);
  return azure(`${at.origin}/${names.slice(0, own).join("/")}`, at.search, under(names.slice(own)));
}
