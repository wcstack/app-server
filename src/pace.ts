/**
 * How fast a page may say something. The changes of a room are made one after another, so who says more than anybody does by hand would keep
 * the others waiting. What comes too fast is not refused: it waits for its turn, in its order, beside what the others say.
 */
import { fromWebSocket, Socket, type WebSocketLike } from "@wcstack/sync";

/** Messages a second: of one connection, and of all that one user has. 0: as many as they like. */
export interface Rates {
  connection: number;
  user: number;
}
export const USUAL: Rates = { connection: 50, user: 200 };
/** So many seconds' worth may come at once. */
const BURST = 4;
/** A long message counts as one for each of these (bytes). */
const PIECE = 16 << 10;
/** What waits, of one user (bytes, messages): who has more is let go, and may come again. */
const HELD = 8 << 20,
  MANY = 2000;
/** As sync has it. */
const AGAIN = 4503;

/** Fills up by `rate` a second. Who finds it empty waits behind those who wait already. */
class Budget {
  private left: number;
  private at = performance.now();
  private line: Promise<void> | null = null;
  constructor(private readonly rate: number) {
    this.left = this.most;
  }
  private get most(): number {
    return this.rate * BURST;
  }
  private fill(): number {
    const now = performance.now();
    this.left = Math.min(this.most, this.left + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    return this.left;
  }
  get full(): boolean {
    return !this.line && this.fill() >= this.most;
  }
  /** null: there was enough, and it is taken. */
  take(cost: number): Promise<void> | null {
    if (!this.rate) return null;
    const need = Math.min(cost, this.most);
    if (!this.line && this.fill() >= need) {
      this.left -= need;
      return null;
    }
    const mine = (this.line ?? Promise.resolve())
      .then(async () => {
        // (a timer may come a little early)
        for (let short = need - this.fill(); short > 0; short = need - this.fill()) await new Promise((ok) => setTimeout(ok, Math.ceil((short / this.rate) * 1000)));
        this.left -= need;
      })
      .finally(() => {
        if (this.line === mine) this.line = null;
      });
    return (this.line = mine);
  }
}
interface Person {
  budget: Budget;
  connections: number;
  bytes: number;
  messages: number;
}
const sizeOf = (data: any): number => data?.length ?? data?.byteLength ?? 0;

export class Pace {
  private readonly people = new Map<string, Person>();
  private sweep = 1000;
  constructor(
    private readonly rates: Rates,
    /** The process is not put to sleep before `run` is over. */
    private readonly awake: (run: () => Promise<unknown>) => unknown,
  ) {}
  private person(id: unknown): Person {
    const key = `${typeof id}:${id}`;
    let p = this.people.get(key);
    if (!p) {
      // (not at once when they leave: who comes again would begin anew)
      if (this.people.size >= this.sweep) {
        for (const [k, q] of this.people) if (!q.connections && q.budget.full) this.people.delete(k);
        this.sweep = Math.max(1000, this.people.size * 2);
      }
      this.people.set(key, (p = { budget: new Budget(this.rates.user), connections: 0, bytes: 0, messages: 0 }));
    }
    return p;
  }
  /** For what a user asks without a connection: waits for their turn. False: too much waits already. */
  async turn(id: unknown, size: number): Promise<boolean> {
    const p = this.person(id);
    if (p.messages >= MANY || p.bytes + size > HELD) return false;
    p.messages++;
    p.bytes += size;
    await p.budget.take(1 + Math.floor(size / PIECE));
    p.messages--;
    p.bytes -= size;
    return true;
  }
  /** `ws` as the app is to hear it. `who`: the id of its user, when it is known; null: nobody, who is let go anyway. */
  of(ws: WebSocketLike | Socket, who: Promise<unknown>): Socket {
    const from = ws instanceof Socket ? ws : fromWebSocket(ws),
      to = new Socket({ send: (t) => from.send(t), close: (code) => from.close(code), waiting: () => from.bufferedAmount }),
      queue: unknown[] = [],
      budgets = [new Budget(this.rates.connection)];
    let person: Person = { budget: budgets[0]!, connections: 0, bytes: 0, messages: 0 },
      known = false,
      /** How many of its budgets have given for the first of the queue. */
      paid = 0,
      busy = false;
    const held = (data: unknown, n: 1 | -1): void => {
      person.messages += n;
      person.bytes += n * sizeOf(data);
    };
    /** Hands on what it may. A promise: the rest has to wait. */
    const go = (): Promise<unknown> | null => {
      while (queue.length && !to.over) {
        const [data] = queue;
        while (paid < budgets.length) {
          // (one message of each connection stands in the line of its user: they take turns)
          const wait = budgets[paid++]!.take(1 + Math.floor(sizeOf(data) / PIECE));
          if (wait) return wait.then(go);
        }
        paid = 0;
        queue.shift();
        held(data, -1);
        to.received(data);
      }
      for (const data of queue.splice(0)) held(data, -1);
      if (from.over) to.closed();
      return null;
    };
    const begin = (): void => {
      if (busy || !known) return;
      const rest = go();
      if (!rest) return;
      busy = true;
      void this.awake(() => rest.finally(() => (busy = false)).then(begin));
    };
    from.on("message", (data) => {
      if (to.over) return;
      queue.push(data);
      held(data, 1);
      if (person.bytes > HELD || person.messages > MANY) to.close(AGAIN);
      begin();
    });
    from.on("close", () => {
      if (known) person.connections--;
      // (what it said before is done)
      if (!queue.length) to.closed();
    });
    void who
      .catch(() => null)
      .then((id) => {
        known = true;
        if (id !== null && id !== undefined) {
          const mine = person;
          person = this.person(id);
          person.bytes += mine.bytes;
          person.messages += mine.messages;
          budgets.push(person.budget);
        }
        if (!from.over) person.connections++;
        begin();
      });
    return to;
  }
}
