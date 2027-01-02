import type { Attrs, Where } from "../base.js";
import type { Tags } from "../markup.js";
import { Env } from "./env.js";
import { RoomFile } from "./room-file.js";
import { RoomUploads } from "./room-uploads.js";
import { Schedule } from "./schedule.js";
import { Session } from "./session.js";
import { Sqlite } from "./sqlite.js";
import { Webhook } from "./webhook.js";

class RoomSqlite extends Sqlite {
  static override check(attrs: Attrs, where: Where): ReturnType<typeof Sqlite.check> {
    const o = Sqlite.check(attrs, where);
    if (attrs.shared !== undefined) o.no("shared: at Cloudflare each room has a database of its own");
    if (/^(?:wcs_|_cf_|sqlite_)/i.test(o.table)) o.no("another name: these are the tags' own, or the platform's");
    return o;
  }
}
const POSTGRES = "not at Cloudflare: there each room has a database of its own (<wcs-server-sqlite>, <wcs-server-session path>)";
/** The tags of server.html at Cloudflare. */
export const components: Tags = {
  "wcs-server-sqlite": RoomSqlite,
  "wcs-server-postgres": POSTGRES,
  "wcs-server-session": Session,
  "wcs-server-session[database-env]": POSTGRES,
  "wcs-server-file": RoomFile,
  "wcs-server-directory": "there is no directory at Cloudflare",
  "wcs-server-uploads": 'there is no disk at Cloudflare: bucket-env="…", the name of an R2 binding',
  "wcs-server-uploads[database-env]": "at Cloudflare the list is in the room's own database: without database-env and table",
  "wcs-server-uploads[bucket-env]": RoomUploads,
  "wcs-server-env": Env,
  "wcs-server-schedule": Schedule,
  "wcs-server-webhook": Webhook,
};
