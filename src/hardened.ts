/** For the first import of a program: before anything else of it is loaded. */
import { harden, holes } from "./harden.js";

harden();
const open = holes();
if (open.length) throw new Error(open.join("; "));
