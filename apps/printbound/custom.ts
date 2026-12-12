import { derivedEid, token } from '@yaks/graph'
import {
  clearPhotos,
  photosAvailable,
  readPhoto,
  referenceReady,
} from '@yaks/print/photos'
import { InputError } from '@yaks/print/refusal'
import type { ServicePorts, Who } from '@yaks/print/service'
import {
  checkCommission,
  completeCommission,
  createCommission,
} from '@yaks/print/shared-checkout'
import { type Binding, identifier, type Store, store } from '@yaks/store'
import { custom } from './offer.ts'
import { illustration } from './characters.ts'

export { custom }

type Brief =
  & {
    email: string
    photos: string[]
    zdr?: boolean
    sheet?: string
    swatch?: string
  }
  & (
    | { recipient: string; idea: string; details: string }
    | { conversation: { role: 'user' | 'assistant'; body: string }[] }
  )

type Order = {
  entity: { eid: string }
  custom_book: {
    brief: Brief
    source?: string
    fixes?: string
    revised?: boolean
  }
  book_preview?: { key: string; document: string }
  print_commission?: { paid?: string; document?: string }
}

export type Sources = Record<string, string>

let originals = async (db: Store, source: string): Promise<Sources> => {
  let [row] = await db.query<{ author_book: { sources?: Sources } }>(
    `.entity.eid=${identifier(source)}&.author_book`,
  )
  return row?.author_book.sources ?? {}
}

export let photosReady = async (app: Binding) => {
  let db = store(app)
  let [settings] = await db.query<{ print_service: { sandbox?: boolean } }>(
    '.print_service&.limit=1',
  )
  let enabled = !!settings?.print_service.sandbox ||
    !!(await db.query('.custom_photos.ready=true&.limit=1')).length
  return enabled && await referenceReady(app)
}

// An author can revise the same brief until they open the payment page.
// A photo conversation can supply only one order, even on a lost reply.
let order = (source: string) =>
  derivedEid(JSON.stringify(['photo book', source]))
let payment = async (db: Store, id: string) => {
  let [row] = await db.query<
    {
      print_checkout: { expires?: string }
      print_commission?: { paid?: string }
    }
  >(`.entity.eid=${id}&.print_checkout&?print_commission`)
  if (row?.print_commission?.paid) return { locked: true }
  let expires = row?.print_checkout.expires
  if (!expires) return {}
  // A platform payment can arrive before its commission callback. Check
  // both before reopening an abandoned checkout.
  if (
    Date.parse(expires) <= Date.now() &&
    !(await db.query(`.order.buyer=${id}&.limit=1`)).length
  ) {
    return { expired: expires }
  }
  return { locked: true }
}

export let locked = async (db: Store, source: string) => {
  let id = order(source)
  if ((await payment(db, id)).locked) return id
}

export let begin = async (
  ports: ServicePorts,
  who: Who,
  brief: Brief,
  source?: string,
) => {
  let id = source ? order(source) : crypto.randomUUID()
  let snapshot = {
    entity: { eid: id },
    custom_book: { brief, ...source && { source } },
  }
  try {
    await createCommission(ports, who, custom, id, snapshot)
  } catch (error) {
    if (!(error instanceof InputError) || error.status !== 409 || !source) {
      throw error
    }
    let state = await payment(ports.store, id)
    if (state.locked) throw error
    let saved = await ports.store.guarded([{
      ...snapshot,
      ...state.expired && { print_checkout: { expires: null } },
      $was: {
        custom_book: { source: token(source) },
        print_checkout: { expires: token(state.expired) },
        print_commission: { paid: null },
      },
    }])
    if (!saved) throw error
  }
  return id
}

let book = async (db: Store, id: string) => {
  let [row] = await db.query<Order>(`.entity.eid=${identifier(id)}`)
  if (!row?.custom_book) throw new InputError('This order is unavailable.')
  return row
}

export let available = async (app: Binding, id: string) => {
  let db = store(app)
  let { custom_book: { source, brief } } = await book(db, id)
  if (!brief.photos.length) return !brief.zdr || await photosReady(app)
  if (!source || !await photosReady(app)) return false
  let files = await originals(db, source)
  return (await Promise.all(
    brief.photos.map((id) =>
      files[id] && photosAvailable(app, files[id], [id])
    ),
  )).every(Boolean)
}

let sale = async (db: Store, row: Order) => {
  let quote = row.print_commission?.paid
  if (!quote) return
  let [payment] = await db.query<{ order: { status: string } }>(
    `.order.quote=${identifier(quote)}`,
  )
  return payment?.order.status
}

export let photo = async (app: Binding, id: string, index: string) => {
  let db = store(app), row = await book(db, id)
  let { source, brief } = row.custom_book

  if (
    !source || row.print_commission?.document ||
    !['paid', 'restored'].includes(await sale(db, row) ?? '')
  ) return
  if (index === 'swatch' || index === 'sheet') {
    let id = brief[index]
    if (id) return illustration(app, id, index === 'swatch')
    return
  }
  let file = /^\d+$/.test(index) && brief.photos[Number(index)]
  if (!file) return
  let group = (await originals(db, source))[file]
  if (group) return readPhoto(app, group, file)
}

export let discard = async (app: Binding, id: string) => {
  let db = store(app), row = await book(db, id)
  let { source, brief } = row.custom_book
  if (!source) return
  if (
    !row.print_commission?.document &&
    !['refunded', 'lost'].includes(await sale(db, row) ?? '')
  ) {
    throw new InputError('The book is still in progress.')
  }
  let files = await originals(db, source)
  let groups = new Set(Object.values(files))
  await Promise.all([...groups].map((group) => clearPhotos(app, group)))
  let entries = await db.query(
    `.entry.session=${identifier(source)}&.attachment`,
  )
  await db.apply([
    {
      entity: row.entity,
      custom_book: { source: null, brief: { ...brief, photos: [] } },
    },
    { entity: { eid: source }, author_book: { sources: null } },
    ...entries.map(({ entity }) => ({ entity, attachment: null })),
  ])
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
  let { sheet, swatch, ...brief } = row.custom_book.brief
  let references = !row.print_commission.document &&
      (brief.photos.length || sheet && swatch) &&
      ['paid', 'restored'].includes(await sale(ports.store, row) ?? '')
    ? { photos: brief.photos, ...sheet && swatch && { sheet, swatch } }
    : undefined
  return {
    ...brief,
    ...references && { references },
    ...!row.print_commission.document && sheet && swatch && {
      sheet: `commissions?book=${id}&sheet=1`,
      swatch: `commissions?book=${id}&swatch=1`,
    },
    ...stage(row),
    photos: row.print_commission.document
      ? []
      : brief.photos.map((_, index) => `commissions?book=${id}&photo=${index}`),
  }
}
