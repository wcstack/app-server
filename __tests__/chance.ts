/** 無作為の入力で試すときの設定。ふだんは毎回同じ入力で、`FRESH=1`（週一回の実行）では、そのつど新しい入力。`SHARE=0.1` では、数を十分の一に。 */
import type { Parameters } from "fast-check";
export const chance = (numRuns: number): Parameters<any> => ({ numRuns: Math.ceil(numRuns * +(process.env.SHARE ?? 1)), ...(process.env.FRESH ? {} : { seed: 20270101 }) });
