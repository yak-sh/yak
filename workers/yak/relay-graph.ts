// A store's graph as its own handlers use it, over its door: every property, as
// it now stands, each write the kernel's.
import type { Claim } from '@yaks/effects'
import { remote } from '@yaks/effects/work'
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'

export let graphOver = (store: Meta) => {
  let read = (q: unknown): Promise<Bundle[]> =>
    store.query(String(q) as never, { trusted: true, live: true })
  // The doors a store serves its own workers. A directory asked in its own
  // process has none.
  let { door } = store
  let doors = door && remote((path, init) =>
    door.consume(
      path,
      async (r) => new Response(await r.text(), { status: r.status }),
      init,
      KERNEL,
    )
  )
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
    ...doors && {
      bindings: doors.tx.bindings,
      land: ({ run, token }: Claim, rows: Bundle[]) =>
        doors.land(run, token, rows),
    },
  }
}
