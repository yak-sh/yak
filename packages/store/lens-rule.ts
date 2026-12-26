// The rule that moves an app's rows to the words its lenses declare. The store
// keeps the newest chain when its code is rolled back.
import {
  compile,
  declaredLenses,
  lensDocAt,
  lensesIn,
  versions,
} from '@yaks/lens'
import type { Bundle, Comp } from '@yaks/graph'
import { type Line, line } from '@yaks/query'
import type { VocabDoc } from '@yaks/vocab'

/** What a lens rule's receipt is kept under, before its version. */
export let LENS_MARK = 'yak/store/lens-contract' as const

/** A store's move from its app's old words to the ones its lenses declare. */
export type LensRule = {
  mark: `yak/store/${string}`
  live?: 'apps'
  find: ReturnType<ReturnType<typeof compile>['find']>
  /** the old properties to shed once every row has moved */
  drop: string[]
  move: (row: Bundle, read?: (line: Line) => Bundle[]) => Bundle[]
}

/** Scoped to this app's own declarations, never a fleet recipe rename. */
export let lensRule = (
  name: string,
  doc: VocabDoc,
  admits: (path: string) => boolean = () => true,
): LensRule | null => {
  if (!declaredLenses(doc)) return null
  let rows = lensesIn([lensDocAt(name, doc)])
  let latest = versions([lensDocAt(name, doc)])
  let lens = compile(
    rows,
    Object.fromEntries(
      Object.keys(latest).map((pkg) => [pkg, 0]),
    ),
  )
  let source = lens.sources
  return {
    mark: `${LENS_MARK}/${Object.values(latest)[0]}`,
    ...(Object.values(doc.$defs ?? {}).some((s) =>
        s.lens === true && s.live === false
      )
      ? {}
      : { live: 'apps' as const }),
    find: lens.find(admits),
    drop: source.filter((path) => {
      let [comp, prop] = path.split('.')
      return prop ? !!doc.$defs?.[comp]?.properties?.[prop] : true
    }),
    move: (row: Bundle, read) => {
      if (
        !source.some((path) => {
          let [comp, prop] = path.split('.')
          return prop
            ? (row[comp] as Comp | undefined)?.[prop] != null
            : !!row[comp]
        })
      ) return []
      // Storage returns null for an empty column. A snapshot's null is
      // absence; a patch's null is a clear, which must not erase its target.
      let present = Object.fromEntries(
        Object.entries(row).map(([name, comp]) => [
          name,
          comp && typeof comp == 'object' && !Array.isArray(comp)
            ? Object.fromEntries(
              Object.entries(comp).filter(([, v]) => v != null),
            )
            : comp,
        ]),
      ) as Bundle
      let facts = lens.views.flatMap((v) =>
        Object.values(v.props).flatMap((p) =>
          'ack' in p
            ? read?.(
              line`.${p.ack.component}&?${
                p.ack.order.split('.')[0]
              }&?${p.ack.mark}&*`,
            ) ?? []
            : []
        )
      )
      let patches = lens.put([present], {
        facts: [row, ...facts],
        migrate: true,
      })
      let patch = patches[0]
      for (let path of source) {
        let [comp, prop] = path.split('.')
        if (!prop) {
          patch[comp] = null
          continue
        }
        if ((row[comp] as Comp | undefined)?.[prop] == null) continue
        patch[comp] = { ...patch[comp] as Comp, [prop]: null }
      }
      return patches
    },
  }
}
