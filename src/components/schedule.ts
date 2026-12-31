import { type Attrs, Component, declare, type Here } from "../base.js";

/** `<wcs-server-schedule every="60000">` (ms) or `at="03:00"` (the server's local time): `fired`. With rooms, each has its turn, those too that nobody is in. */
export class Schedule extends Component {
  static readonly attributes = ["every", "at"];
  static readonly wcBindable = declare(["fired"]);
  static check(attrs: Attrs): void {
    Schedule.next(attrs)();
  }
  static clock(attrs: Attrs, bound: Record<string, string>): { key: string; next(): number } {
    return { key: `schedule ${attrs.every ?? attrs.at} ${JSON.stringify(bound)}`, next: Schedule.next(attrs) };
  }
  private static next({ every, at }: Attrs): () => number {
    const no = (): never => {
      throw new Error('<wcs-server-schedule>: every="60000" (ms) or at="03:00"');
    };
    if ((every === undefined) === (at === undefined)) no();
    if (at === undefined) return () => (+every! >= 1 && Number.isFinite(+every!) ? +every! : no());
    const [, h, m] = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at) ?? no();
    return () => {
      const now = Date.now(),
        d = new Date(now);
      d.setHours(+h!, +m!, 0, 0);
      // (a timer may be a moment early: that is this time, not the next)
      if (+d - now < 1000) d.setDate(d.getDate() + 1);
      return +d - now;
    };
  }
  constructor(attrs: Attrs, where: Here) {
    super();
    // (done once what its handlers wrote is saved, or refused: the hub says so in the log)
    where.timer(Schedule.clock(attrs, where.bound).key, () => this.ask("fired", { at: Date.now() }).catch(() => {}));
  }
}
