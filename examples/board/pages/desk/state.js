// The page's own state: nobody else has it, and it is gone with the page. The rooms are in it, at the place `mount=` says.
export default {
  brief: false,
  /** @returns {string} */
  get label() {
    return this.brief ? "Show those done, too" : "Hide those done";
  },
  /** @returns {number} */
  get left() {
    return [...this["red.cards"], ...this["blue.cards"]].filter((card) => !card.done).length;
  },
  toggle() {
    this.brief = !this.brief;
  },
};
