// The address a letter is for, kept with the letters. A letter's `mail` is read
// only by an app's owners and editors, but the `email{address}` row its
// `deliver.to` names carries no such mark, so in a public app anybody listed
// who had been written to. `email` itself cannot be kept (a public staff list
// uses it), so the row is marked when it is nothing but an address: a row the
// app also gave something of its own (`individual`, a form's `form_mail`) is
// left as the app wrote it. A text's `deliver.to` names a `phone{number}` row
// (@yaks/phone) the same way, so the words a store's addresses are written in
// are given, and a row of nothing but them is kept. A form's `notify`
// (@yaks/forms) names whom its letters will go to, so it marks them as well.
// Where such a row holds more, a title say, its address alone is kept, by
// `email.private`: titling a row is not choosing to publish an address. An app
// that means to show one writes `private: false`, and nothing here is marked.

import { type Bundle, type Eid, hook, merged, type Plugin } from '@yaks/graph'
import { comps } from '@yaks/graph/bundle'
import { PROVENANCE } from '@yaks/graph/provenance'
import type { Tx } from '@yaks/graph/storage'
import { after, each } from '@yaks/fp'
import { and, eq, parse } from '@yaks/query'
import { wearer } from './arrive.ts'
import { DELIVER, EMAIL, RECIPIENT } from './comp.ts'

/** The row a letter can name as its recipient, keeping new addresses on
 * file in the same write as the letter. */
export let recipientOf = async (
  graph: Pick<Tx, 'read'>,
  address: string,
  domain?: string,
): Promise<{ to: Eid; made: Bundle[] }> => {
  if (!address) return { to: '', made: [] }
  let known = await wearer(graph, address, domain)
  return known
    ? { to: known, made: [] }
    : { to: '$to', made: [{ entity: { eid: '$to' }, [EMAIL]: { address } }] }
}

/** Whether a row is only an address: it wears one of `addresses` and
 * nothing of an app's own. */
export let bare = (row: Bundle, addresses: string[] = [EMAIL]): boolean => {
  let names = comps(row).filter(([, c]) => c != null).map(([n]) => n)
  return names.some((n) => addresses.includes(n)) &&
    names.every((n) =>
      addresses.includes(n) || n == RECIPIENT || PROVENANCE.includes(n)
    )
}

let pointing = (tx: Tx, eid: Eid) =>
  tx.about ? tx.about([eid], [DELIVER]) : tx.read(and(eq(`${DELIVER}.to`, eid)))

// Everyone the stored lists name. An app has a handful of forms, and only a
// batch writing an unmarked address asks.
let listing = (tx: Tx, lists: [comp: string, prop: string][]) =>
  each(
    lists,
    new Set<unknown>(),
    (all, [comp, prop]) =>
      after(
        tx.read(parse(`.${comp}.${prop}&.fields=${comp}.${prop}`)),
        (rows) => {
          for (let row of rows) {
            let eids = (row[comp] as Record<string, unknown> | undefined)
              ?.[prop]
            if (Array.isArray(eids)) eids.forEach((eid) => all.add(eid))
          }
          return all
        },
      ),
  )

/** The patch that keeps the address of a row a list names, or null: a row that
 * is only an address is marked `recipient`, and one holding more keeps its
 * `email` private. A row that already says either way is left. */
export let keeping = (
  row: Bundle,
  addresses: string[] = [EMAIL],
): Bundle | null => {
  let { eid } = row.entity
  let said = (row[EMAIL] as { private?: unknown } | null | undefined)?.private
  if (row[RECIPIENT] || said === false) return null
  if (bare(row, addresses)) return { entity: { eid }, [RECIPIENT]: {} }
  return row[EMAIL] && said == null
    ? { entity: { eid }, [EMAIL]: { private: true } }
    : null
}

// The marks owed to the addresses this batch writes or names, as
// they will stand once it is written: an address a letter or a list in the
// batch names, or one in the batch that a stored letter or list names. A store
// that answers without waiting is not made to wait: a batch that names no
// address is passed through as it came.
let marking =
  (addresses: string[], lists: [comp: string, prop: string][]) =>
  (bundles: Bundle[], tx: Tx): Bundle[] | Promise<Bundle[]> => {
    let named = new Set<Eid>(), written = new Set<Eid>()
    let listed = new Set<Eid>()
    for (let b of bundles) {
      let to = (b[DELIVER] as { to?: unknown } | null | undefined)?.to
      if (typeof to == 'string') named.add(to)
      for (let [comp, prop] of lists) {
        let eids = (b[comp] as Record<string, unknown> | null | undefined)
          ?.[prop]
        if (Array.isArray(eids)) eids.forEach((eid) => listed.add(eid))
      }
      if (addresses.some((a) => b[a])) written.add(b.entity.eid)
    }
    let eids = [...new Set([...named, ...listed, ...written])]
    if (!eids.length) return bundles
    let stored: ReturnType<typeof listing> | undefined
    return after(
      tx.get(eids),
      (held) =>
        after(
          each(eids, [] as Bundle[], (marks, eid) => {
            let row = bundles.filter((b) => b.entity.eid == eid).reduce(
              merged,
              held.find((h) => h.entity.eid == eid) ?? null,
            )
            if (!row) return marks
            // An app that shows an address on purpose takes back the mark.
            if (
              row[RECIPIENT] &&
              (row[EMAIL] as { private?: unknown } | undefined)?.private ===
                false
            ) return [...marks, { entity: { eid }, [RECIPIENT]: null }]
            let owed = keeping(row, addresses)
            if (!owed) return marks
            let mark = (is: boolean) => is ? [...marks, owed] : marks
            let byList = () =>
              listed.has(eid) ? mark(true) : after(
                stored ??= listing(tx, lists),
                (all) => mark(all.has(eid)),
              )
            // A letter keeps only a row that is nothing but its address.
            if (!owed[RECIPIENT]) return byList()
            return named.has(eid) || listed.has(eid) ? mark(true) : after(
              pointing(tx, eid),
              (letters) => letters.length ? mark(true) : byList(),
            )
          }),
          (marks) => [...bundles, ...marks],
        ),
    )
  }

/**
 * Marks the address a letter is for `recipient` when it is only an address, so
 * an app's owners and editors read it and a stranger does not. `addresses` are
 * the words an address is written in: `email`, and `phone` where texts go.
 * `lists` are the properties, beside `deliver.to`, that list whom letters will
 * go to, such as a form's `notify`; an address one names is marked whichever of
 * the two is written first, and one on a row holding more is kept by
 * `email.private` instead, so the rest of the row stays readable. An address
 * that says `private: false` is shown on purpose and never marked.
 *
 * ```ts
 * import { graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * import { mailDoc, recipients } from '@yaks/mail'
 * import { equal } from '@yaks/testing'
 *
 * let vocab = loadVocab([mailDoc])
 * let g = graph({ storage: ram(vocab), vocab, plugins: [recipients()] })
 * await g.apply([
 *   { entity: { eid: 'a' }, email: { address: 'ann@example.com' } },
 *   { entity: { eid: 'l' }, mail: {}, deliver: { to: 'a' } },
 * ])
 * equal((await g.read('.recipient')).map((b) => b.entity.eid), ['a'])
 * ```
 */
export let recipients = (
  addresses: string[] = [EMAIL],
  lists: [comp: string, prop: string][] = [],
): Plugin => ({
  name: '@yaks/mail/recipients',
  // It only adds a mark to the batch, so a check of a batch can run without it
  // writing.
  admission: () => true,
  hooks: {
    rules: hook(
      [...addresses, DELIVER, ...lists.map(([comp]) => comp)],
      marking(addresses, lists),
    ),
  },
})
