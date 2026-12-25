// A store's graph as its own handlers use it, over its door: every property, as
// it now stands, each write the kernel's.
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'

export let graphOver = (store: Meta) => {
  let read = (q: unknown): Promise<Bundle[]> =>
    store.query(String(q) as never, { trusted: true, live: true })
  return {
    read,
    get: async (eids: string[], comps?: string[]): Promise<Bundle[]> =>
      eids.length
        ? await read(
          `${line`.entity.eid=${eids}`}&${
            comps ? comps.map((c) => `?${c}`).join('&') : '*'
          }`,
        )
        : [],
    apply: (rows: Bundle[]) => store.apply(rows, KERNEL),
  }
}
