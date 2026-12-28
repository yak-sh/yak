/**
 * An adoption's rows read without a graph, so a page can draw and undo one:
 * what changed, its verdict in a line, and the rows that revert it.
 *
 * A revert is the same change backwards, written as its own adoption that
 * `reverts` the first: the rows its `sets` wrote over are put back
 * (`restores`), or the skill's text goes back to `before`, and the variant
 * loses its mark; or the result loses its `best`, so the one before stands
 * again. Whether an adoption is reverted is read from the rows, never stored.
 *
 * @module
 */
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import { type Runs, share } from './count.ts'

/** What an adoption changed. */
export type What = 'instruction' | 'persona' | 'model' | 'best'

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)

let bookkeeping = (k: string) => k == 'entity' || k[0] == '$'

/// restoring([{ entity: { eid: 'p' }, helper: { model: 'b', effort: 'low' } }], [{ entity: { eid: 'p' }, helper: { model: 'a', persona: 'n' } }]) -> [{ entity: { eid: 'p' }, helper: { model: 'a', effort: null } }]
/// restoring([{ entity: { eid: 'e' }, contains: null }], [{ entity: { eid: 'e' }, contains: {} }]) -> [{ entity: { eid: 'e' }, contains: {} }]
/// restoring([{ entity: { eid: 'e' }, flag: { on: true } }], []) -> [{ entity: { eid: 'e' }, flag: null }]
/** The rows that put back what `rows` write over, from `held`, the same
 * entities as they stand before: each property written as it was, `null`
 * where it had none; a component the rows remove, whole; a component they
 * add, removed. */
export let restoring = (rows: Bundle[], held: Bundle[]): Bundle[] => {
  let was = new Map(held.map((b) => [b.entity.eid, b]))
  return rows.map((row) => {
    let h = was.get(row.entity.eid)
    return Object.fromEntries(
      Object.entries(row).map(([k, v]) => {
        if (bookkeeping(k)) return [k, v]
        let before = h?.[k] as Comp | undefined
        if (!before || v == null) return [k, before ?? null]
        return [
          k,
          Object.fromEntries(
            Object.keys(v as Comp).map((p) => [p, before[p] ?? null]),
          ),
        ]
      }),
    ) as Bundle
  })
}

/// let a = { entity: { eid: 'a' }, adoption: { what: 'instruction', round: 'r', target: 's', from: 'v1', to: 'v2', before: 'long', after: 'short' }, doc: { title: 'Short, for pitching' } }
/// reverting(a, 'b')[0] -> { entity: { eid: 's' }, content: { body: 'long' } }
/// reverting(a, 'b')[1] -> { entity: { eid: 'v2' }, adopted: null }
/// reverting(a, 'b')[2].doc -> { title: 'Reverted: Short, for pitching' }
/// let set = { entity: { eid: 'a' }, adoption: { what: 'persona', round: 'r', target: 'e', to: 'v2', sets: [{ entity: { eid: 'e' }, contains: null }], restores: [{ entity: { eid: 'e' }, contains: {} }] }, doc: { title: 'Without M-96' } }
/// reverting(set, 'b')[0] -> { entity: { eid: 'e' }, contains: {} }
/// reverting(set, 'b')[2].adoption.restores -> [{ entity: { eid: 'e' }, contains: null }]
/** The rows that undo adoption `a`, with their own adoption row at `eid`. */
export let reverting = (a: Bundle, eid: Eid = mint()): Bundle[] => {
  let o = comp(a, 'adoption')
  let to = str(o.to)
  let sets = o.sets as Bundle[] | undefined
  let restores = (o.restores ?? []) as Bundle[]
  let undo: Bundle[] = o.what == 'best'
    ? [{ entity: { eid: to }, best: null }]
    : [
      ...sets ? restores : [
        { entity: { eid: str(o.target) }, content: { body: str(o.before) } },
      ],
      { entity: { eid: to }, adopted: null },
    ]
  return [...undo, {
    entity: { eid },
    adoption: {
      what: o.what,
      round: o.round,
      target: o.target,
      ...o.from ? { to: o.from } : { to },
      from: to,
      ...o.what == 'best' ? {} : { before: o.after, after: o.before },
      ...sets ? { sets: restores, restores: sets } : {},
      reverts: a.entity.eid,
    },
    doc: { title: `Reverted: ${str(comp(a, 'doc').title)}` },
  }]
}

let pct = (x: number) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`

/// verdictLine({ passes: { arm: [9, 10], against: [8, 10] }, rise: -0.12, size: [2900, 3100] }) -> 'passes 9/10 (up to 39% may miss), was 8/10 (up to 51% may miss) · tokens -12% · instructions 2900 tokens (was 3100)'
/// verdictLine({ dimensions: { looks: 'better', ease: 'same' } }) -> 'looks better · ease same'
/// verdictLine(undefined) -> ''
/** An adoption's verdict in a line: passes, tokens and the instructions'
 * size, after and before; or a contest's call on each dimension. */
export let verdictLine = (v: Comp | undefined): string => {
  if (!v) return ''
  if (v.dimensions) {
    return Object.entries(v.dimensions as Record<string, string>)
      .map(([d, call]) => `${d} ${call}`).join(' · ')
  }
  let { arm, against } = (v.passes ?? {}) as Record<string, Runs>
  let size = v.size as number[] | undefined
  return [
    arm && `passes ${share(arm)}, was ${share(against)}`,
    typeof v.rise == 'number' && `tokens ${pct(v.rise)}`,
    size && `instructions ${size[0]} tokens (was ${size[1]})`,
  ].filter(Boolean).join(' · ')
}
