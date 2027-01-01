// The file checkpoint keeps its per-page mark chunks so an older Worker can
// still resume. The progress record can also point to blocks of those chunks;
// cold steps read each block in one request instead of rereading every page.
import { lanes } from '@yaks/fp'
import type { Marks } from './marks.ts'
import type { Checkpoints } from './paged-types.ts'

export let MARK_BLOCK: number = 32
let READS = 6

export type MarkBlocks = Record<number, string>

type Need = <T>(work: Checkpoints, at: string) => Promise<T>
type Chunk = (i: number) => string

export let replayMarks = async (
  work: Checkpoints,
  need: Need,
  set: Marks,
  count: number,
  chunk: Chunk,
  blocks: MarkBlocks = {},
): Promise<string[]> => {
  let keys: { key: string; tail: boolean }[] = []
  let end = count - count % MARK_BLOCK
  for (let i = 0; i < count;) {
    let block = i < end && blocks[i]
    keys.push({ key: block || chunk(i), tail: i >= end })
    i += block ? MARK_BLOCK : 1
  }
  let tail: string[][] = []
  await lanes(READS)(keys, async ({ key, tail: partial }) => {
    let rows = await need<string[]>(work, key)
    for (let row of rows) set.addMark(BigInt(`0x${row}`))
    if (partial) tail.push(rows)
  })
  return tail.flat()
}
