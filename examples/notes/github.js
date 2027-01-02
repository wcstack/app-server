// Signing in with GitHub (OAuth 2, with PKCE). Another provider has other addresses, and its own word for who somebody is.
// Register the app at https://github.com/settings/developers, with the callback https://<your site>/sign-in/github/back
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// (the two addresses are others for a GitHub Enterprise Server)
const { GITHUB_ID, GITHUB_SECRET, GITHUB_AT = "https://github.com", GITHUB_API = "https://api.github.com" } = process.env;
export const ready = Boolean(GITHUB_ID && GITHUB_SECRET);

const word = () => randomBytes(32).toString("base64url");
/** Where the browser goes, and what it has to bring back. @param {string} back */
export function ask(back) {
  const state = word(),
    verifier = word(),
    to = new URL("/login/oauth/authorize", GITHUB_AT);
  // (no `scope`: who it is, is all that is asked)
  for (const [k, v] of Object.entries({ client_id: GITHUB_ID ?? "", redirect_uri: back, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })) to.searchParams.set(k, v);
  return { to: to.href, kept: `${state}.${verifier}` };
}
/** @param {string} a @param {string} b */
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** @param {string | URL} url @param {RequestInit} init @returns {Promise<any>} */
async function json(url, init) {
  const r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return r.json();
}
/**
 * Who came back. `kept`: what this very browser was given by `ask`. Without it anybody could send somebody a link that signs them in as
 * another. Throws when it is not as it should be.
 * @param {URLSearchParams} query @param {string} kept @param {string} back
 */
export async function answer(query, kept, back) {
  const [state = "", verifier = ""] = kept.split("."),
    code = query.get("code");
  if (!state || !/^[\w-]{43}$/.test(query.get("state") ?? "") || !same(query.get("state") ?? "", state)) throw new Error("not what this browser asked for");
  if (!code) throw new Error(`no code: ${query.get("error")?.slice(0, 50)}`);
  const { access_token: token, error } = await json(new URL("/login/oauth/access_token", GITHUB_AT), {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: GITHUB_ID ?? "", client_secret: GITHUB_SECRET ?? "", code, redirect_uri: back, code_verifier: verifier }).toString(),
  });
  // (it says so with a 200)
  if (typeof token !== "string") throw new Error(`no token: ${error}`);
  const { id, login } = await json(new URL(`${GITHUB_API}/user`), { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "app-server-notes" } });
  // (`login` can be changed, and then another may have it: `id` stays. The token is not kept: nothing else is asked with it)
  if (!Number.isSafeInteger(id)) throw new Error("GitHub did not say who it is");
  return { subject: String(id), name: String(login).slice(0, 50) };
}
