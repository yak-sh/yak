// Write bounded inventory pages in source order, and read one page at a time.
import { decode, encode, PART_BYTES } from './objects.ts'
import type { Compression, Inventory, Json, Payload, Tree } from './types.ts'
import type { Plant } from './tree.ts'

export type Listed = Payload & {
  name: string
  count: number
  compression: Compression
  metadata?: Json
}
export type Catalog = Inventory & { pages: Tree | null }

let pageSize = 256
let brackets = (rows: Uint8Array[], size: number): Uint8Array => {
  let out = new Uint8Array(size), at = 1
  out[0] = 91
  for (let row of rows) {
    if (at > 1) out[at++] = 44
    out.set(row, at)
    at += row.length
  }
  out[at] = 93
  return out
}

export let paging = (
  tree: Plant,
): {
  add(row: Listed): Promise<void>
  /** Write the rows held as a page now, so none is only in memory. */
  flush(): Promise<void>
  finish(): Promise<Tree | null>
} => {
  let rows: Uint8Array[] = [], bytes = 2
  let flush = async () => {
    if (!rows.length) return
    await tree.leaf(brackets(rows, bytes))
    rows = []
    bytes = 2
  }
  return {
    add: async (entry) => {
      let row = encode(entry)
      if (row.length + 2 > PART_BYTES) {
        throw new Error('backup inventory entry exceeds page limit')
      }
      if (rows.length >= pageSize || bytes + row.length + 1 > PART_BYTES) {
        await flush()
      }
      bytes += row.length + (rows.length ? 1 : 0)
      rows.push(row)
    },
    flush,
    finish: async () => {
      await flush()
      return await tree.finish()
    },
  }
}

export let counted = (value: number): number => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('invalid backup count')
  }
  return value
}

export let rowsOf = async function* (
  pages: AsyncIterable<Uint8Array>,
): AsyncGenerator<Listed> {
  for await (let page of pages) {
    let rows = decode<Listed[]>(page)
    if (!Array.isArray(rows) || !rows.length || rows.length > pageSize) {
      throw new Error('invalid backup inventory page')
    }
    for (let row of rows) {
      counted(row.bytes)
      counted(row.count)
      if (row.compression !== 'none' && row.compression !== 'gzip') {
        throw new Error('invalid backup compression')
      }
      yield row
    }
  }
}
