import { AccessError, InputError } from '@yaks/print/refusal'
import { runtime } from '@yaks/print/runtime'
import { caller } from '@yaks/print/service'
import {
  createCheckout,
  openCheckout,
  quoteCheckout,
  readCheckout,
  readShipping,
  reorderCheckout,
} from '@yaks/print/shared-checkout'
import type { Address } from '@yaks/print/lulu'
import { store } from '@yaks/store'
import { root } from '@yaks/store/request'
import { Button } from '@yaks/ui/parts'
import { h } from 'preact'
import { type Asked, page } from './checkout-page.ts'
import { available, progress, respond } from './custom.ts'
import { createPreview, previewBook, readPreview } from './preview.ts'
import { bookPage } from './preview-view.ts'
import { seller } from './request.ts'
import { note } from './site/note.ts'
import type { Environment } from './worker.ts'

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow, noarchive',
}
let path = (id: string) => `checkout?book=${encodeURIComponent(id)}`
let uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

let unavailable = (base: string, request: Request) =>
  html(
    request,
    note(
      base,
      'Checkout link unavailable',
      h(
        'p',
        {},
        'Check the link in your email or contact PrintBound for a new link.',
      ),
      h(Button, { href: 'mailto:hello@printbound.net' }, 'Contact PrintBound'),
    ),
    410,
  )

let html = (request: Request, body: string, status = 200) =>
  new Response(request.method === 'HEAD' ? null : body, {
    status,
    headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
  })

let refusal = (error: unknown) => {
  if (error instanceof AccessError || error instanceof InputError) {
    return error.message
  }
  throw error
}

/** A bearer link to the newest shared edition's preview and checkout: the
 * buyer's address is asked here, shipping is priced live for it, and Stripe
 * opens at the level chosen with that address already on it. */
export let checkoutDoor = async (
  request: Request,
  env: Environment,
): Promise<Response> => {
  let params = new URL(request.url).searchParams, home = root(request)
  let id = params.get('book')
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) {
    return new Response(null, { status: 405, headers })
  }
  if (
    request.method === 'POST' && request.headers.get('origin') !== home.origin
  ) {
    return new Response(null, { status: 403, headers })
  }
  if (!id || !uuid.test(id)) return unavailable(home.href, request)
  // The seller's settings, the link and its orders are read at once, beside
  // the page's file (a POST answered with a redirect draws no page), and
  // then the preview with the edition the link sells and the shipping asked.
  let drawn = request.method === 'POST' ? null : bookPage(env.FILES, home.href)
  let graph = store(env.APP)
  let [ports, book] = await Promise.all([
    runtime(env, seller(request)),
    readCheckout({ store: graph, now: () => new Date().toISOString() }, id),
  ])
  if (!book) return unavailable(home.href, request)
  let asked = params.get('shipping')
  let stage = book.commission && book.status === 'paid'
    ? await progress(graph, id)
    : undefined
  let edition = book.commission ? stage : book
  let [preview, shipping] = await Promise.all([
    edition?.preview && edition.document
      ? readPreview(graph, edition.preview, edition.document)
      : null,
    asked && book.status === 'available'
      ? readShipping(ports, id, asked).catch((error) => {
        refusal(error)
        return undefined
      })
      : undefined,
  ])
  if (
    (!book.commission || stage?.document) &&
    (!preview || preview.document.id !== edition?.document ||
      !book.commission && preview.document.revision !== book.manifest.revision)
  ) {
    return unavailable(home.href, request)
  }
  let show = async (state: Asked, status = 200) =>
    html(
      request,
      await page(
        drawn ?? bookPage(env.FILES, home.href),
        {
          base: home.href,
          book: book!,
          preview,
          stage,
          at: new URL(path(id), home).href,
          returned: params.get('returned') === '1',
          asked: state,
        },
      ),
      status,
    )
  let go = (location: string) =>
    new Response(null, { status: 303, headers: { ...headers, location } })
  if (
    request.method !== 'POST' ||
    !stage && !['available', 'paid'].includes(book.status)
  ) {
    return show({ shipping })
  }
  let form = Object.fromEntries(
    [...await request.formData()].flatMap(([key, value]) =>
      typeof value === 'string' ? [[key, value]] : []
    ),
  )
  try {
    // More copies of the book the buyer has: a custom book's approved
    // edition, else the one this link sold.
    if (form.action === 'more') {
      let { id: next } = await reorderCheckout(ports, id, {
        document: edition?.document ?? '',
        preview: edition?.preview ?? '',
      })
      return go(new URL(path(next), home).href)
    }
    if (book.status !== 'available' && !stage) return show({ shipping })
    if (stage) {
      if (
        !preview || preview.document.id !== form.document ||
        !['fixes', 'approve'].includes(form.action)
      ) {
        throw new InputError('Open the current preview to review your book.')
      }
      if (form.action === 'fixes' && !form.fixes?.trim()) {
        throw new InputError('List the changes you’d like to request.')
      }
      await respond(
        ports,
        id,
        form.document,
        form.action === 'fixes' ? form.fixes : undefined,
      )
      return go(new URL(path(id), home).href)
    }
    if (book.commission && !await available(env.APP, id)) {
      throw new InputError(
        'Your photos are unavailable. Please start a new book or contact us. You haven’t been charged.',
      )
    }
    if (form.quote) {
      let here = path(id) + (shipping ? `&shipping=${shipping.id}` : '')
      let { url } = await openCheckout(ports, id, caller(request), {
        success: path(id) + '&returned=1',
        cancel: here,
      }, form.quote)
      return go(url)
    }
    let priced = await quoteCheckout(ports, id, form)
    return go(new URL(`${path(id)}&shipping=${priced.id}#buy`, home).href)
  } catch (error) {
    let said = refusal(error)
    if (stage || form.action === 'more') {
      return show({ error: said, fixes: form.fixes }, 409)
    }
    book = await readCheckout(ports, id)
    if (!book) return unavailable(home.href, request)
    if (book.status !== 'available') return go(new URL(path(id), home).href)
    let typed = form.quote ? undefined : form as unknown as Address
    return show({ shipping, typed, error: said }, 409)
  }
}

/** Prepare a link from a finished studio document and trusted reference quotes. */
export let shareDoor = async (
  request: Request,
  env: Environment,
): Promise<Response> => {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers })
  }
  let who = caller(request), role = request.headers.get('x-yak-role')
  if (
    !who.person || !['owner', 'editor'].includes(role ?? '') ||
    request.headers.has('x-yak-visit')
  ) {
    return new Response(null, { status: 403, headers })
  }
  let args = await request.json().catch(() => null)
  let book = args?.book, doc = args?.document, references = args?.references
  if (
    typeof book !== 'string' || !uuid.test(book) || typeof doc !== 'string' ||
    !Array.isArray(references) ||
    !references.length ||
    !references.every((value) => typeof value === 'string')
  ) {
    throw new InputError(
      'Choose a prepared document and its shipping quote IDs.',
    )
  }
  let db = store(env.APP), record = await previewBook(db, book)
  if (!record || record.book_prepared?.document.id !== doc) {
    throw new InputError('Choose the prepared edition of the studio book.')
  }
  let preview = await createPreview(db, record)
  let { id } = await createCheckout(
    await runtime(env, seller(request)),
    doc,
    references,
    who,
    preview,
  )
  return Response.json({ url: new URL(path(id), root(request)).href }, {
    headers,
  })
}
