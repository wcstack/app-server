// Who has an account, and who is signed in. It is never sent to a browser.
// One file, for one server. For several, keep the three tables in the PostgreSQL that the rooms use, too; what
// calls these functions then has to `await` them.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const DAYS = 30;
/** @type {DatabaseSync | undefined} */
let opened;
function db() {
  if (opened) return opened;
  const dir = fileURLToPath(new URL("./data/", import.meta.url));
  mkdirSync(dir, { recursive: true });
  opened = new DatabaseSync(`${dir}accounts.db`, { timeout: 1000 });
  opened.exec(`
    CREATE TABLE IF NOT EXISTS account (id text PRIMARY KEY, name text NOT NULL, login text UNIQUE, salt blob, hash blob) STRICT;
    CREATE TABLE IF NOT EXISTS identity (provider text, subject text, account text NOT NULL REFERENCES account, PRIMARY KEY (provider, subject)) STRICT;
    CREATE TABLE IF NOT EXISTS session (token blob PRIMARY KEY, account text NOT NULL REFERENCES account, until integer NOT NULL) STRICT;
  `);
  return opened;
}

// Passwords. What is kept is the work of scrypt on them, which costs 32 MiB and some time at each guess (one of the settings OWASP gives).
// So only two are worked out at once, and a crowd is sent away instead of taking all there is.
let working = 0;
/** @type {(() => void)[]} */
const waiting = [];
/** @param {string} password @param {Uint8Array} salt @returns {Promise<Buffer | null>} null: too many at once */
async function hashOf(password, salt) {
  if (working < 2) working++;
  else if (waiting.length < 50) await new Promise((go) => waiting.push(() => go(null)));
  else return null;
  try {
    return await new Promise((ok, no) => scrypt(password.normalize("NFKC"), salt, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 2 ** 26 }, (e, hash) => (e ? no(e) : ok(hash))));
  } finally {
    const next = waiting.shift();
    if (next) next();
    else working--;
  }
}
/** "Ann" and "ann" are one account. @param {string} name */
const loginOf = (name) => name.normalize("NFKC").toLowerCase();

/**
 * @param {string} name @param {string} password
 * @returns {Promise<{ id: string } | { why: "name" | "password" | "taken" | "busy" }>}
 */
export async function signUp(name, password) {
  if (!/^[\p{L}\p{N}_-]{2,30}$/u.test(name)) return { why: "name" };
  // (long, and nothing about what it has to be made of. A real site looks it up among those that were stolen elsewhere, too)
  if ([...password].length < 15 || password.length > 200) return { why: "password" };
  const login = loginOf(name);
  if (db().prepare("SELECT 1 FROM account WHERE login = ?").get(login)) return { why: "taken" };
  const salt = randomBytes(16),
    hash = await hashOf(password, salt),
    id = randomUUID();
  if (!hash) return { why: "busy" };
  // (somebody may have taken it meanwhile)
  const { changes } = db().prepare("INSERT INTO account (id, name, login, salt, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT (login) DO NOTHING").run(id, name, login, salt, hash);
  return changes ? { id } : { why: "taken" };
}

// Guesses at one name: after five wrong ones each next has to wait, twice as long each time, up to a quarter of an hour. Only the name is
// counted: where a request comes from is known to the proxy before the server, and a limit for each address belongs there.
/** @type {Map<string, { wrong: number, until: number }>} */
const guesses = new Map();
const QUARTER = 900_000;
const NOBODY = randomBytes(16);
/**
 * @param {string} name @param {string} password
 * @returns {Promise<{ id: string } | { why: "wrong" | "wait" | "busy" }>}
 */
export async function check(name, password) {
  const login = loginOf(name),
    now = Date.now();
  if (login.length > 100 || password.length > 200) return { why: "wrong" };
  for (const [k, g] of guesses) if (g.until + QUARTER < now) guesses.delete(k);
  const before = guesses.get(login),
    wrong = (before?.wrong ?? 0) + 1;
  if (before && before.wrong >= 5 && before.until > now) return { why: "wait" };
  // (counted before it is worked out: a hundred at once are a hundred)
  guesses.set(login, { wrong, until: now + (wrong < 5 ? 0 : Math.min(1000 * 2 ** (wrong - 5), QUARTER)) });
  const row = /** @type {{ id: string, salt: Uint8Array, hash: Uint8Array } | undefined} */ (db().prepare("SELECT id, salt, hash FROM account WHERE login = ?").get(login)),
    // (for nobody, too: how long it takes does not say whether there is such a name)
    hash = await hashOf(password, row?.salt ?? NOBODY);
  if (!hash) return { why: "busy" };
  if (!row || !timingSafeEqual(hash, row.hash)) return { why: "wrong" };
  guesses.delete(login);
  return { id: row.id };
}

/**
 * The account of who signed in elsewhere. It is found by what the provider calls them for good, never by a name or an address: whoever has
 * the same name there is not for that the same person here.
 * @param {string} provider @param {string} subject @param {string} name
 */
export function from(provider, subject, name) {
  const known = db().prepare("SELECT account FROM identity WHERE provider = ? AND subject = ?").get(provider, subject);
  if (known) return String(known.account);
  const id = randomUUID();
  db().exec("BEGIN IMMEDIATE");
  try {
    db().prepare("INSERT INTO account (id, name) VALUES (?, ?)").run(id, name);
    db().prepare("INSERT INTO identity (provider, subject, account) VALUES (?, ?, ?)").run(provider, subject, id);
    db().exec("COMMIT");
  } catch (e) {
    db().exec("ROLLBACK");
    throw e;
  }
  return id;
}

// Sessions. The browser has a random word, and the file only its hash: who reads the file cannot sign in with it. Kept here and not in a
// signed cookie, a session is over the moment its row is gone.
/** @param {string} token */
const kept = (token) => createHash("sha256").update(token).digest();
/** @param {string} account */
export function begin(account) {
  const token = randomBytes(32).toString("base64url"),
    now = Date.now();
  db().prepare("DELETE FROM session WHERE until < ?").run(now);
  db().prepare("INSERT INTO session (token, account, until) VALUES (?, ?, ?)").run(kept(token), account, now + DAYS * 86_400_000);
  return { token, seconds: DAYS * 86_400 };
}
/** @param {string} token @returns {{ id: string, name: string, until: number } | null} */
export const whose = (token) =>
  /** @type {any} */ (db().prepare("SELECT account.id, name, until FROM session JOIN account ON account.id = account WHERE token = ? AND until > ?").get(kept(token), Date.now())) ?? null;
/** @param {string} token */
export const end = (token) => void db().prepare("DELETE FROM session WHERE token = ?").run(kept(token));
/** On every device: call it when a password is changed, too. @param {string} account */
export const endAll = (account) => void db().prepare("DELETE FROM session WHERE account = ?").run(account);
