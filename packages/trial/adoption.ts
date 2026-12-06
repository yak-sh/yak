/**
 * An adoption's rows read without a graph, so a page can draw and undo one:
 * what changed, its verdict in a line, and the rows that revert it.
 *
 * A revert is the same change backwards, written as its own adoption that
 * `reverts` the first: the skill's text goes back to `before` and the variant
 * loses its mark, or the result loses its `best`, so the one before stands
 * again. Whether an adoption is reverted is read from the rows, never stored.
 *
 * @module
 */
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'

/** What an adoption changed. */
export type What = 'instruction' | 'persona' | 'model' | 'best'

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)

/// let a = { entity: { eid: 'a' }, adoption: { what: 'instruction', round: 'r', target: 's', from: 'v1', to: 'v2', before: 'long', after: 'short' }, doc: { title: 'Short, for pitching' } }
/// reverting(a, 'b')[0] -> { entity: { eid: 's' }, content: { body: 'long' } }
/// reverting(a, 'b')[1] -> { entity: { eid: 'v2' }, adopted: null }
/// reverting(a, 'b')[2].doc -> { title: 'Reverted: Short, for pitching' }
/** The rows that undo adoption `a`, with their own adoption row at `eid`. */
export let reverting = (a: Bundle, eid: Eid = mint()): Bundle[] => {
  let o = comp(a, 'adoption')
  let to = str(o.to)
  let undo: Bundle[] = o.what == 'best'
    ? [{ entity: { eid: to }, best: null }]
    : [
      { entity: { eid: str(o.target) }, content: { body: str(o.before) } },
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
      reverts: a.entity.eid,
    },
    doc: { title: `Reverted: ${str(comp(a, 'doc').title)}` },
  }]
}

let pct = (x: number) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`

/// verdictLine({ passes: { arm: [9, 10], against: [8, 10] }, rise: -0.12, size: [2900, 3100] }) -> 'passes 9/10 (was 8/10) · tokens -12% · instructions 2900 tokens (was 3100)'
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
  let { arm, against } = (v.passes ?? {}) as Record<string, number[]>
  let size = v.size as number[] | undefined
  return [
    arm && `passes ${arm[0]}/${arm[1]} (was ${against[0]}/${against[1]})`,
    typeof v.rise == 'number' && `tokens ${pct(v.rise)}`,
    size && `instructions ${size[0]} tokens (was ${size[1]})`,
  ].filter(Boolean).join(' · ')
}
