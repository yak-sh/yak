import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { same } from '@yaks/fp'
import { line, sub } from '@yaks/query'

type Reader = Pick<Graph, 'read' | 'get'>
type Page = { rows: Bundle[]; count: number }

let WORDS = [
  'created',
  'order',
  'gift',
  'refund_request',
  'refund_sent',
  'refund_failed',
  'refund_retry',
  'completed',
  'sale_access',
  'sale_artifact',
  'service_quote',
  'service_checkout',
  'artifact',
  'attachment',
  'blob',
  'doc',
  'email',
  'mail',
  'deliver',
  'delivered',
  'bounced',
]
let PAGE = 64
let REFUND_MARKS = ['refund_sent', 'refund_failed', 'refund_retry', 'completed']
let DELIVERY_MARKS = ['delivered', 'bounced']

let saleRow = (row: Bundle): Bundle => {
  let words = [
    'created',
    'sale_access',
    ...row.order || row.gift ? ['order', 'gift', 'doc'] : [],
    ...row.refund_request ? ['refund_request', ...REFUND_MARKS] : [],
    ...row.service_quote ? ['service_quote', 'service_checkout'] : [],
    ...row.sale_artifact ? ['sale_artifact'] : [],
    ...row.artifact ? ['artifact', 'blob'] : [],
    ...row.attachment ? ['attachment'] : [],
    ...row.mail && row.deliver
      ? ['mail', 'deliver', 'doc', ...DELIVERY_MARKS]
      : [],
    ...row.email ? ['email'] : [],
  ]
  return Object.assign(
    { entity: { eid: row.entity.eid } },
    Object.fromEntries(
      words.filter((word) => row[word]).map((word) => [
        word,
        row[word],
      ]),
    ),
  )
}

/** The platform rows that survive an app rewind. Older orders and their
 * letters can predate sale_access. Follow the stable receipt identity and
 * keep its recipient and delivery marks together with it. */
export let salesForRestore = async function* (g: Reader): AsyncGenerator<Page> {
  let cursor = line``
  for (;;) {
    let sales = await g.read(
      line`(.order | .gift | .refund_request | .sale_access | .sale_artifact) ?order ?gift ?sale_artifact .order=entity.eid .limit=${PAGE} ${
        sub(cursor)
      }`,
    )
    if (!sales.length) return
    let orderCount = sales.filter((row) => row.order).length
    let ids = new Set(sales.map((row) => row.entity.eid))
    let add = (id: string) => {
      if (id && !ids.has(id)) {
        ids.add(id)
        return true
      }
      return false
    }
    let refs: string[] = [], artifacts: string[] = []
    for (let row of sales) {
      if (row.order || row.gift) {
        let receipt = derivedEid(`${row.entity.eid}-letter`)
        if (add(receipt)) refs.push(receipt)
      }
      let artifact = (row.sale_artifact as Comp | undefined)?.artifact
      if (typeof artifact == 'string') {
        if (add(artifact)) refs.push(artifact)
        artifacts.push(artifact)
      }
    }
    if (artifacts.length) {
      let uses = await g.read(
        line`.attachment.blob=${artifacts} .fields=attachment.blob`,
      )
      for (let { entity } of uses) if (add(entity.eid)) refs.push(entity.eid)
    }
    let rows = await g.get(
      [...sales.map((row) => row.entity.eid), ...refs],
      WORDS,
    )
    let recipients: string[] = []
    for (let row of rows) {
      let to = (row.deliver as Comp | undefined)?.to
      if (typeof to == 'string' && add(to)) recipients.push(to)
    }
    rows.unshift(
      ...await g.get(recipients, ['email', 'sale_access', 'created']),
    )
    yield {
      count: orderCount,
      rows: rows.filter((row) => !row.tombstone).map(saleRow),
    }
    cursor = line`.after=${sales.at(-1)!.entity.eid}`
  }
}

let patch = (row: Bundle, old?: Bundle): Bundle => {
  let out: Bundle = { entity: row.entity }
  for (let word of WORDS) {
    let next = row[word] as Comp | undefined
    let was = old?.[word] as Comp | undefined
    if (word == 'doc' && (old?.order || old?.gift)) continue
    if (same(was, next)) continue
    if (!next) {
      // Absence of these marks is meaningful, including a refund that
      // succeeded after it had failed, and a receipt retried after a bounce.
      if (
        row.refund_request && REFUND_MARKS.includes(word) ||
        row.deliver && DELIVERY_MARKS.includes(word)
      ) out[word] = null
      continue
    }
    out[word] = {
      ...Object.fromEntries(Object.keys(was ?? {}).map((key) => [key, null])),
      ...next,
    }
  }
  return out
}

/** Land accepted payment facts at their original eids. Copying the letter
 * and its delivery marks in one patch keeps the sender from owing it again. */
export let replaySales = async (
  g: Pick<Graph, 'get' | 'apply'>,
  rows: Bundle[],
): Promise<void> => {
  let old = new Map(
    (await g.get(rows.map((row) => row.entity.eid), WORDS))
      .map((row) => [row.entity.eid, row]),
  )
  let changed = rows.map((row) => patch(row, old.get(row.entity.eid)))
    .filter((row) => Object.keys(row).length > 1)
  if (changed.length) {
    await g.apply(changed, { trusted: true, replica: true, stamp: false })
  }
}
