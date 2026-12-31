/** 名前の付いた操作を、ある長さまでのすべての順に実際のアプリへ行い、そのつど法則を確かめる。短い順に試すので、最初の反例がいちばん短い。 */
export interface World {
  /** 操作を一つ行う。破れた法則があれば、「法則: 何が違うか」。 */
  do(op: string): Promise<string | null>;
  /** 最後に確かめること（届くのを待つもの）。 */
  settle(): Promise<string | null>;
  end(): Promise<void>;
}
export type Make = () => Promise<World>;

export async function run(make: Make, ops: readonly string[]): Promise<string | null> {
  const w = await make();
  try {
    for (const op of ops) {
      const broken = await w.do(op);
      if (broken) return broken;
    }
    return await w.settle();
  } finally {
    await w.end();
  }
}
function* sequences(names: readonly string[], length: number): Generator<string[]> {
  if (!length) return yield [];
  for (const before of sequences(names, length - 1)) for (const n of names) yield [...before, n];
}
/** 法則 → それを破る最も短い操作の並び。`together`: 同時に試す世界の数。 */
export async function explore(make: Make, names: readonly string[], depth: number, together = 1): Promise<{ tried: number; broken: Record<string, string> }> {
  const broken: Record<string, string> = {};
  let tried = 0;
  for (let n = 1; n <= depth; n++) {
    const all = sequences(names, n);
    await Promise.all(
      Array.from({ length: together }, async () => {
        for (const ops of all) {
          tried++;
          const why = await run(make, ops);
          if (why) broken[why.split(":")[0]!] ??= `${ops.join(" → ")}: ${why}`;
        }
      }),
    );
    // （長い並びは、もう破れた法則をまた破るだけ）
    if (Object.keys(broken).length) break;
  }
  return { tried, broken };
}
/** 週一回の実行では、これを深くする。 */
export const DEPTH = (usual: number): number => +(process.env.DEPTH ?? usual);
