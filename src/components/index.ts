import type { Kind } from "../base.js";
import { Directory } from "./directory.js";
import { Env } from "./env.js";
import { File } from "./file.js";
import { Schedule } from "./schedule.js";
import { Session } from "./session.js";
import { Sqlite } from "./sqlite.js";
import { Uploads } from "./uploads.js";
import { Webhook } from "./webhook.js";

/** The tags of server.html. */
export const components: Readonly<Record<string, Kind>> = {
  "wcs-server-sqlite": Sqlite,
  "wcs-server-session": Session,
  "wcs-server-file": File,
  "wcs-server-directory": Directory,
  "wcs-server-uploads": Uploads,
  "wcs-server-env": Env,
  "wcs-server-schedule": Schedule,
  "wcs-server-webhook": Webhook,
};
