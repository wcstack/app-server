// A room for each user alone: what only they may see.
import boards from "../../members.json" with { type: "json" };

/** @satisfies {import("@wcstack/app-server").RoomAccess} */
const access = {
  mode: "single",
  // (the boards they are on: it is what the page knows of its user)
  profile: (user) => ({
    id: user.id,
    boards: Object.entries(boards).flatMap(([name, people]) => (Object.hasOwn(people, user.id) ? [{ name, role: people[user.id] }] : [])),
  }),
  shape: (t) => ({ memo: t.text(500) }),
  write: ["memo"],
};

export default access;
