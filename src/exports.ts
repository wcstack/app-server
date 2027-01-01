export type { AppAccess, Route } from "./app.js";
export { refuse } from "@wcstack/sync";
export type { Data } from "@wcstack/state/hub";
import type { AppAccess } from "./app.js";
/** access.js as it is: for the compiler, which then knows `t`, and what the shape says (`Data<typeof access.shape>`). */
export const defineAccess = <const A extends AppAccess>(access: A): A => access;
