// A session's reads go stale as the graph changes. `stale` answers which rows
// in context no longer read as the session was shown them, and only for the
// fields it was shown. `told` says each such row in one line, once.

import type { Bundle } from '@yaks/graph'

/** The characters a row's line may take before it names its changed fields
 * and asks for a fresh read instead. */
export const CAP = 1200

/** A result in context and the rows it showed, as they read when it ran. */
export type Shown = { rows: Bundle[] }

/** A row whose shown fields no longer read as they were shown. `is` is the
 * value now, undefined where the field is gone; `gone` marks a deleted row. */
export type Change = {
  eid: string
  props: Record<string, { was: unknown; is: unknown }>
  gone?: boolean
}

// Every `comp.prop` of a row, with its value. Entity ids and `$was` are not
// fields a session reads.
let fields = (b: Bundle): Map<string, unknown> => {
  let out = new Map<string, unknown>()
  for (let [comp, value] of Object.entries(b)) {
    if (comp == 'entity' || comp == '$was') continue
    if (!value || typeof value != 'object' || Array.isArray(value)) continue
    for (let [prop, v] of Object.entries(value)) out.set(`${comp}.${prop}`, v)
  }
  return out
}

let same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) == JSON.stringify(b)

/**
 * The rows in context that no longer read as shown. The newest result showing
 * a row is what the session knows of it. A row is not stale where the session
 * made the change (`updated.via`), or where it reads as that result showed it.
 * A row absent from `now` is deleted, and is stale.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let shown = [{ rows: [{ entity: { eid: 't1' }, doc: { body: 'Keep it.' } }] }]
 * let now = [{ entity: { eid: 't1' }, doc: { body: 'Sync it.' } }]
 * assertEquals(stale(shown, now, 'me'), [
 *   { eid: 't1', props: { 'doc.body': { was: 'Keep it.', is: 'Sync it.' } } },
 * ])
 * ```
 */
export let stale = (
  shown: Shown[],
  now: Bundle[],
  session: string,
): Change[] => {
  let latest = new Map<string, Bundle>()
  for (let { rows } of shown) for (let b of rows) latest.set(b.entity.eid, b)
  let current = new Map(now.map((b) => [b.entity.eid, b]))
  return [...latest].flatMap(([eid, was]): Change[] => {
    let is = current.get(eid)
    if (is && fields(is).get('updated.via') == session) return []
    let after = is ? fields(is) : new Map<string, unknown>()
    let props: Change['props'] = {}
    for (let [key, v] of fields(was)) {
      if (!same(v, after.get(key))) props[key] = { was: v, is: after.get(key) }
    }
    if (is && !Object.keys(props).length) return []
    return [is ? { eid, props } : { eid, props, gone: true }]
  })
}

// The value a changed field reads as now. A text shows its lines the session
// was not shown; anything else shows as JSON.
let render = (was: unknown, is: unknown): string => {
  if (is === undefined) return 'removed'
  if (typeof is != 'string') return JSON.stringify(is)
  let old = new Set(typeof was == 'string' ? was.split('\n') : [])
  let changed = is.split('\n').filter((l) => !old.has(l))
  return changed.length ? changed.join(' / ') : JSON.stringify(is)
}

let line = (c: Change): string => {
  if (c.gone) return `${c.eid}: deleted.`
  let parts = Object.entries(c.props).map(([key, { was, is }]) =>
    `${key}: ${render(was, is)}`
  )
  let text = `${c.eid}: ${parts.join('; ')}`
  return text.length <= CAP
    ? text
    : `${c.eid}: ${
      Object.keys(c.props).join(', ')
    } changed; read it again with graph_show.`
}

/** What a change is told by: its row and what it now reads. A row told once
 * in this form is not told again. */
export let keyOf = (c: Change): string =>
  JSON.stringify([
    c.eid,
    !!c.gone,
    Object.entries(c.props).map(([k, v]) => [k, v.is]),
  ])

/**
 * The text that tells a session of stale rows: one line a row, with the
 * changed fields as they now read. A row whose change is in `sent` is left
 * out; the caller adds `keyOf` of each change it tells.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let c = { eid: 't1', props: { 'doc.body': { was: 'Keep it.', is: 'Sync it.' } } }
 * assertEquals(told([c]), 't1: doc.body: Sync it.')
 * assertEquals(told([c], new Set([keyOf(c)])), '')
 * ```
 */
export let told = (
  changes: Change[],
  sent: ReadonlySet<string> = new Set(),
): string => changes.filter((c) => !sent.has(keyOf(c))).map(line).join('\n')
