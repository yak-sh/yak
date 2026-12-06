// App answers are trusted when every row has known writers. A browser
// stamp can stand for a member who later claimed it.
import { type Bundle, type Comp, type Graph, isAlias } from '@yaks/graph'
import { type Built, conjoin, line, sub, whole } from '@yaks/query'
import { deliveryField } from '@yaks/mail'
import { authors } from '@yaks/provenance/authorship'
import { idOf } from '@yaks/platform/listing'
import { appNotice } from '@yaks/platform/operator-source'
import type { Directory } from './directory.ts'
import type { Reach } from './reach.ts'

type Stamp = { by?: string | { eid: string } | null; via?: string | null }

let eidsOf = (out: Bundle[]) => [...new Set(out.map((b) => b.entity.eid))]

// An answer's own words (`$said`, `$fault`) are no row of any store: they are
// heard without a read, which would only ask every store the person reaches
// for a row none holds, and wait on the slowest (T-5233).
let worded = (eids: string[]) => eids.some(isAlias)

// The same words once a writing tool's call ledger kept them (ledger.ts): an
// eid of their own, still aimed at the call they answer (@yaks/tools `said`).
// No app's row is: `output` is the invocation's word. An app_preview waited
// up to 5.7 s on that read after its page was back (T-5232).
let answering = (out: Bundle[]) =>
  out.some((b) => (b.output as Comp | undefined)?.source != null)

// What a row's writers are read with: their stamps, and the writers its store
// reads out of its spans or, for a delivered row, the spans themselves.
let WRITERS =
  line`created,updated,authorship.writers,delivered,mail.to,mail.message_id`
let SPANS = line`created,updated,authorship,delivered,mail.to,mail.message_id`

let unsigned = (s?: Stamp | null) => !s?.by && !s?.via

// A row's writers as its store read them (`authorship.writers`,
// @yaks/provenance/writers), or its stamps when it holds no attribution. A
// delivered row's are its spans', save the unsigned ones on the fields its
// delivery wrote, so those rows read their spans.
let writersOf = (row: Bundle): Stamp[] => {
  let held = row.authorship as { writers?: Stamp[] } | undefined
  if (row.delivered) {
    return authors(
      row,
      (path, span) => !unsigned(span) || !deliveryField(row, path),
    )
  }
  return held?.writers ?? authors(row)
}

/** Whether the Operator's own store answered words, or a row that is
 * hearsay. Reads may project away a notice's source and hearsay mark, so
 * those are read again by identity, including for notices already kept by
 * older code. */
export let heardIn = async (g: Pick<Graph, 'read'>, out: Bundle[]) => {
  let eids = eidsOf(out)
  if (!eids.length) return false
  if (worded(eids)) return true
  let rows = await g.read(
    line`.entity.eid=${eids}&.fields=created,heard,operator_request.channel,notice,system,channel,content.body`,
  )
  return rows.length < eids.length ||
    rows.some((b) =>
      b.heard || (b.operator_request as Comp | undefined)?.channel == 'app' ||
      appNotice(b, String((b.content as Comp | undefined)?.body ?? ''))
    )
}

/** Whether an app answer includes words whose writers cannot all be vouched
 * for. A projected row may omit its stamps, so read them again by identity,
 * each row's distinct writers rather than its spans (a delivered row's spans),
 * in the one app the answer was read from (`within`, attachment-core.ts
 * `readIn`) when it was: asked of every store in reach, the read woke each
 * cold store to answer nothing, 3 s after a script's reads of one app had
 * answered in 0.2 s (bug bdf40021). */
export let unvouched = async (
  g: Pick<Graph, 'read'>,
  dir: Pick<Directory, 'members' | 'browserOwners'>,
  reach: Reach[],
  person: string,
  operator: string,
  out: Bundle[],
  within?: string,
) => {
  let eids = eidsOf(out)
  if (!eids.length) return false
  if (worded(eids) || answering(out)) return true
  let read = async (ids: string[], fields: Built) => {
    let asked = line`.entity.eid=${ids}&.fields=${sub(fields)}`
    return await g.read(within ? whole(conjoin(asked, `.in=${within}`)) : asked)
  }
  let spans = (ids: string[]) => read(ids, SPANS)
  // A store still on the code before `authorship.writers` refuses the word,
  // and reads its spans instead.
  // TODO(T-5207): drop the fallback once every store serves the new code.
  let rows = await read(eids, WRITERS).catch(() => spans(eids))
  let delivered = rows.filter((b) => b.delivered).map((b) => b.entity.eid)
  if (delivered.length) {
    let spanned = new Map(
      (await spans(delivered)).map((b) => [b.entity.eid, b]),
    )
    rows = rows.map((b) => spanned.get(b.entity.eid) ?? b)
  }
  if (
    rows.length < eids.length || rows.some((b) => unsigned(b.created as Stamp))
  ) {
    return true
  }
  let writers = rows.map(writersOf)
  if (writers.some((row) => !row.length || row.some(unsigned))) {
    return true
  }
  let stamps = writers.flat()
  let by = new Set(stamps.flatMap((s) => s.by ? [idOf(s.by)] : []))
  let anonymous = [
    ...new Set(stamps.flatMap((s) => !s.by && s.via ? [s.via] : [])),
  ]
  if (anonymous.length) {
    let owners = await dir.browserOwners(anonymous)
    if (anonymous.some((via) => !owners.has(via))) return true
    for (let p of owners.values()) by.add(p)
  }
  let spaces = new Set([operator, ...reach.map((r) => r.space.eid)])
  let others = [...by].filter((p) => p != person && !spaces.has(p))
  if (!others.length) return false
  let members = new Set(
    (await Promise.all([...spaces].map((eid) => dir.members({ eid })))).flat(),
  )
  return others.some((p) => !members.has(p))
}
