// A session's reads go stale as the graph changes. `stale` answers which rows
// in context no longer read as the session was shown them, and only for the
// fields it was shown. `told` says each such row in one line, once. Pure
// values: the caller reads the rows and keeps what was told.

import type { Bundle } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'

/** The characters a row's line may take before it names its changed fields
 * and asks for a fresh read instead. */
export const CAP = 1200

/** The tellings a row gets since it was read: a row that keeps changing is
 * not told a third time, until the session reads it again. */
export const TELLINGS = 2

/** One row a result showed: its eid, and the SHA-256 of each shown property's
 * value as JSON, by component. No value is kept. */
export type ShownRow = {
  eid: string
  comps: Record<string, Record<string, string>>
}

/** A result in context and the rows it showed, as they read when it ran. */
export type Shown = { rows: ShownRow[] }

/** A row whose shown fields no longer read as they were shown. `is` is the
 * value now, undefined where the field is gone; `gone` marks a deleted row. */
export type Change = {
  eid: string
  props: Record<string, { is: unknown }>
  gone?: boolean
}

/** The SHA-256 of a value as a shown row keeps it. */
export let digest = (v: unknown): string => sha256(JSON.stringify(v) ?? 'null')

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

/**
 * The rows in context that no longer read as shown. The newest result showing
 * a row is what the session knows of it. A row is not stale where the session
 * made the change (`updated.via`). A row absent from `now` is deleted, and is
 * stale.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { digest, stale } from './read-context.ts'
 * let shown = [{ rows: [{ eid: 't1', comps: { doc: { body: digest('Keep it.') } } }] }]
 * let now = [{ entity: { eid: 't1' }, doc: { body: 'Sync it.' } }]
 * assertEquals(stale(shown, now, 'me'), [
 *   { eid: 't1', props: { 'doc.body': { is: 'Sync it.' } } },
 * ])
 * ```
 */
export let stale = (
  shown: Shown[],
  now: Bundle[],
  session: string,
): Change[] => {
  let latest = new Map<string, ShownRow>()
  for (let { rows } of shown) for (let r of rows) latest.set(r.eid, r)
  let current = new Map(now.map((b) => [b.entity.eid, b]))
  return [...latest].flatMap(([eid, was]): Change[] => {
    let is = current.get(eid)
    if (!is) return [{ eid, props: {}, gone: true }]
    let after = fields(is)
    if (after.get('updated.via') == session) return []
    let props: Change['props'] = {}
    for (let [comp, shownProps] of Object.entries(was.comps)) {
      for (let [prop, hash] of Object.entries(shownProps)) {
        let key = `${comp}.${prop}`
        let v = after.get(key)
        if (digest(v) != hash) props[key] = { is: v }
      }
    }
    return Object.keys(props).length ? [{ eid, props }] : []
  })
}

// The value a changed field reads as now. Without the text it was shown, a
// text has no changed-lines form: the whole value is said, as it stands.
let show = (is: unknown): string =>
  is === undefined ? 'removed' : typeof is == 'string' ? is : JSON.stringify(is)

let line = (c: Change): string => {
  if (c.gone) return `${c.eid}: deleted.`
  let parts = Object.entries(c.props).map(([key, { is }]) =>
    `${key}: ${show(is)}`
  )
  let text = `${c.eid}: ${parts.join('; ')}`
  return text.length <= CAP
    ? text
    : `${c.eid}: ${
      Object.keys(c.props).join(', ')
    } changed; read it again with graph_show.`
}

/** What a change is told by, as a SHA-256: its row and what it now reads. A
 * row told once in this form is not told again. */
export let keyOf = (c: Change): string =>
  sha256(JSON.stringify([
    c.eid,
    !!c.gone,
    Object.entries(c.props).map(([k, v]) => [k, v.is]),
  ]))

/**
 * The text that tells a session of stale rows: one line a row, with the
 * changed fields as they now read. A row whose change is in `sent` is left
 * out; the caller adds `keyOf` of each change it tells.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { keyOf, told } from './read-context.ts'
 * let c = { eid: 't1', props: { 'doc.body': { is: 'Sync it.' } } }
 * assertEquals(told([c]), 't1: doc.body: Sync it.')
 * assertEquals(told([c], new Set([keyOf(c)])), '')
 * ```
 */
export let told = (
  changes: Change[],
  sent: ReadonlySet<string> = new Set(),
): string => changes.filter((c) => !sent.has(keyOf(c))).map(line).join('\n')
