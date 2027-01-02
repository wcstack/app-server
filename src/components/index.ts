import type { Kind } from "../base.js";
import { Directory } from "./directory.js";
import { Env } from "./env.js";
import { File } from "./file.js";
import { Postgres } from "./postgres.js";
import { Schedule } from "./schedule.js";
import { Session } from "./session.js";
import { PostgresSession } from "./session-postgres.js";
import { Sqlite } from "./sqlite.js";
import { Uploads } from "./uploads.js";
import { BucketUploads } from "./uploads-bucket.js";
import { Webhook } from "./webhook.js";

/** The tags of server.html. (`[database-env]`: with this attribute, it is another one.) */
export const components: Readonly<Record<string, Kind>> = {
  "wcs-server-sqlite": Sqlite,
  "wcs-server-postgres": Postgres,
  "wcs-server-session": Session,
  "wcs-server-session[database-env]": PostgresSession,
  "wcs-server-file": File,
  "wcs-server-directory": Directory,
  "wcs-server-uploads": Uploads,
  "wcs-server-uploads[bucket-env]": BucketUploads,
  "wcs-server-env": Env,
  "wcs-server-schedule": Schedule,
  "wcs-server-webhook": Webhook,
};
