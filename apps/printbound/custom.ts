import { derivedEid, token } from '@yaks/graph'
import { InputError } from '@yaks/print/refusal'
import type { ServicePorts, Who } from '@yaks/print/service'
import {
  checkCommission,
  completeCommission,
  createCommission,
} from '@yaks/print/shared-checkout'
import { identifier, type Store } from '@yaks/store'
import { custom } from './offer.ts'

export { custom }

type Brief =
  & {
    email: string
    photos: string[]
  }
  & (
    | { recipient: string; idea: string; details: string }
    | { conversation: { role: 'user' | 'assistant'; body: string }[] }
  )

type Order = {
  entity: { eid: string }
  custom_book: { brief: Brief; fixes?: string; revised?: boolean }
  book_preview?: { key: string; document: string }
  print_commission?: { paid?: string; document?: string }
}

export let begin = async (ports: ServicePorts, who: Who, brief: Brief) => {
  let id = crypto.randomUUID()
  await createCommission(ports, who, custom, id)
  await ports.store.apply([{ entity: { eid: id }, custom_book: { brief } }])
  return id
}

let book = async (db: Store, id: string) => {
  let [row] = await db.query<Order>(`.entity.eid=${identifier(id)}`)
  if (!row?.custom_book) throw new InputError('This order is unavailable.')
  return row
}

let stage = (
  { custom_book: work, book_preview: preview, print_commission: order }: Order,
) => ({
  document: preview?.document,
  preview: preview?.key,
  requested: work.revised ? undefined : work.fixes,
  revised: !!work.revised,
  approved: !!order?.document,
})

export let progress = async (db: Store, id: string) => stage(await book(db, id))

let inbox = 'hello@printbound.net'
let link = (id: string) => 'https://printbound.net/checkout?book=' + id

// A sandbox keeps the same letter for inspection without requesting delivery.
let mail = async (
  db: Store,
  id: string,
  to: string,
  title: string,
  body: string,
) => {
  let [settings] = await db.query<
    { print_service: { sandbox?: boolean; preview?: boolean } }
  >(
    '.print_service&.limit=1',
  )
  let send = settings && !settings.print_service.sandbox &&
    !settings.print_service.preview
  let address = derivedEid(JSON.stringify(['book address', id, to]))
  let letter = derivedEid(JSON.stringify(['book letter', id, title]))
  return [
    { entity: { eid: address }, email: { address: to } },
    {
      entity: { eid: letter },
      doc: { title, body },
      mail: { from: inbox, target: id },
      ...send && { deliver: { to: address } },
    },
  ]
}

let notify = (db: Store, id: string, title: string) =>
  mail(
    db,
    id,
    inbox,
    title,
    `Open the paid brief with PrintBound’s custom_books command using order ${id}. Follow printbound-redraw to prepare and share the preview.`,
  )

export let paid = async (db: Store, id: string) => {
  let row = await book(db, id)
  if (!row.print_commission?.paid) throw new InputError('Payment is pending.')
  await db.apply(await notify(db, id, 'Make a paid custom picture book'))
}

let changed = () =>
  new InputError('The book changed. Reopen your link to see it.', 409)

// An approval and a correction request compete for exactly the edition shown.
let guard = (row: Order) => ({
  book_preview: { document: token(row.book_preview?.document) },
  custom_book: { fixes: token(row.custom_book.fixes) },
  print_commission: { document: null },
})

export let respond = async (
  ports: ServicePorts,
  id: string,
  document: string,
  fixes?: string,
) => {
  let db = ports.store, row = await book(db, id)
  let current = stage(row)
  if (
    !document || current.document !== document || current.approved ||
    current.requested || !row.print_commission?.paid
  ) throw changed()
  if (fixes === undefined) {
    return completeCommission(ports, id, document, guard(row))
  }
  if (current.revised) {
    throw new InputError('You’ve already used your round of fixes.')
  }
  if (!fixes.trim() || fixes.length > 2000) {
    throw new InputError('Tell us what to fix in up to 2,000 characters.')
  }
  await checkCommission(ports, id, document)
  let saved = await db.guarded([
    {
      entity: row.entity,
      custom_book: { fixes: fixes.trim() },
      $was: guard(row),
    },
    ...await notify(db, id, 'Small fixes requested on a custom picture book'),
  ])
  if (!saved) throw changed()
}

let publish = async (ports: ServicePorts, row: Order, document: string) => {
  let id = row.entity.eid, current = stage(row)
  if (
    current.approved || current.document && !current.requested ||
    current.document === document
  ) throw changed()
  await checkCommission(ports, id, document)
  let revised = !!current.requested
  let body = revised
    ? 'We’ve made your changes. Please look through the new pages and approve the book for our final check before printing.'
    : 'Look through every page. You can ask for one round of small fixes or approve the book for our final check before printing.'
  let saved = await ports.store.guarded([
    {
      entity: row.entity,
      book_preview: { key: current.preview ?? crypto.randomUUID(), document },
      custom_book: { revised },
      $was: guard(row),
    },
    ...await mail(
      ports.store,
      id,
      row.custom_book.brief.email,
      revised
        ? 'Your updated book is ready to review'
        : 'Your book is ready to review',
      body + '\n\n[Review your book](' + link(id) +
        ')\n\nKeep this link private. Anyone with it can see your order and approve it.',
    ),
  ])
  if (!saved) throw changed()
  return { id, document }
}

export let commissions = async (
  ports: ServicePorts,
  id?: string,
  document?: string,
) => {
  if (!id) {
    let orders = await ports.store.query<Order>(
      '.print_commission.paid&.custom_book&!print_commission.document&?book_preview',
    )
    return orders.map((row) => ({
      id: row.entity.eid,
      status: stage(row).requested
        ? 'fixes'
        : row.book_preview
        ? 'preview'
        : 'paid',
    }))
  }
  let row = await book(ports.store, id)
  if (!row.print_commission?.paid) throw new InputError('Payment is pending.')
  if (document) return publish(ports, row, identifier(document))
  let { brief } = row.custom_book
  return {
    ...brief,
    ...stage(row),
    photos: await Promise.all(
      brief.photos.map(async (blob) => (await ports.link(blob)).url),
    ),
  }
}
