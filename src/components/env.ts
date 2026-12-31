import { type Attrs, Component, declare, NAME, type Where } from "../base.js";

const FLAGS = new Map([["true", true], ["1", true], ["false", false], ["0", false], ["", false]]);
/**
 * `<wcs-server-env name type default public>`: `value` is that one variable, read once. It is the server's own: bound to a path the pages
 * share, the server does not start, unless `public` says that it may be seen. A key or a password has no tag: a component takes the name
 * of its variable (`token-env`).
 */
export class Env extends Component {
  static readonly attributes = ["name", "type", "default", "public"];
  static readonly wcBindable = declare(["value"]);
  static check(attrs: Attrs, _where: Where, bind: (core: object) => void): void {
    bind(new Env(attrs));
  }
  readonly value: string | number | boolean;
  /** (the hub reads it) */
  readonly serverOnly: boolean;
  constructor({ name = "", type = "text", default: other, public: shown }: Attrs) {
    super();
    if (!NAME.test(name)) throw new Error("<wcs-server-env>: name=");
    // (the message names the variable, not what is in it)
    const no = (why: string): never => {
        throw new Error(`<wcs-server-env name="${name}">: ${why}`);
      },
      text = process.env[name] ?? other ?? no("the environment has none, and there is no default="),
      is = `is not a ${type}`;
    if (type === "text") this.value = text;
    else if (type === "number") this.value = text.trim() !== "" && Number.isFinite(+text) ? +text : no(is);
    else if (type === "flag") this.value = FLAGS.get(text) ?? no(is);
    else this.value = no("type is text, number or flag");
    this.serverOnly = shown === undefined;
  }
}
