import { type Binding, identifier, Refusal, store } from '@yaks/store'
import { principal, who } from '@yaks/store/caller'
import { root } from '@yaks/store/request'
import {
  type Attached,
  type Book,
  PreparationRefusal,
  type Service,
  studio,
} from './source.ts'
import { stored } from '@yaks/print/render'
import { createPreview, revokePreview } from './preview.ts'
import { priced } from './edition.ts'

/** A saved book as the studio shows it: with what it prints as and about
 * what it costs, for its prepared pages once there are some. */
let shown = (book: Book) => {
  let pages = book.book_prepared?.document.pages
    .filter((page) => page.role === 'interior').length
  return { ...book, book_priced: priced(book.book_source, pages || undefined) }
}

// What each upload may be, by its first bytes.
let kinds: Record<Attached, Record<string, string>> = {
  pdf: { '%PDF-': 'application/pdf' },
  cover: {
    '%PDF-': 'application/pdf',
    '\x89PNG': 'image/png',
    '\xff\xd8\xff': 'image/jpeg',
  },
}
let kind = (role: Attached, bytes: Uint8Array) => {
  let head = String.fromCharCode(...bytes.subarray(0, 5))
  let mime = Object.entries(kinds[role])
    .find(([magic]) => head.startsWith(magic))?.[1]
  if (!mime) {
    throw new Refusal(
      role == 'pdf'
        ? 'Upload your book as a PDF.'
        : 'Upload the cover as a PDF, PNG or JPEG.',
    )
  }
  return mime
}

// The studio prepares a file in this Worker's memory, so it takes one up to
// 25 MB; a larger book is sent to be checked by hand (site/send.ts).
let STUDIO_MOST = 25 * 1024 * 1024
let TOO_LARGE =
  'The studio takes files up to 25 MB. Send a bigger book at printbound.net/send-your-book and we’ll set it up by hand.'

let refusals = {
  changed_source: 'Studio draft changed during preparation',
  composition: 'Studio composition refused a preparation',
  request: 'Studio preparation request was refused',
}

let reportRefusal = async (
  app: Binding,
  request: Request,
  route: string,
  error: Refusal,
) => {
  let reason: PreparationRefusal['reason'] | 'request' =
    error instanceof PreparationRefusal ? error.reason : 'request'
  // A draft with neither a PDF nor text is the customer's own input, and the
  // refusal already tells them what to add: nothing failed, so nothing reports.
  if (reason === 'missing_source') return
  let message = refusals[reason]
  try {
    let response = await app.fetch('/report', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'worker',
        page: new URL('studio/' + route, root(request)).href,
        message: `${message} (${error.status})`,
        mechanism: 'catch',
      }),
    })
    if (!response.ok) {
      throw new Error(`Report door answered ${response.status}`)
    }
  } catch (failure) {
    console.error('Could not report studio preparation refusal', {
      route,
      reason,
      failure,
    })
  }
}

export type Env = { APP: Binding; STORE: Binding; FILES: Binding }
export let storefront = async (
  request: Request,
  env: Env,
  service: Service,
): Promise<Response | null> => {
  let url = new URL(request.url), route = url.pathname.split('/studio/')[1]
  if (!route) return null
  let caller = who(request), db = store(env.APP), desk = studio(db, service)
  try {
    if (route === 'drafts') {
      return await env.STORE.fetch('/drafts', {
        method: request.method,
        ...request.method === 'POST'
          ? {
            headers: { 'content-type': 'application/json' },
            body: await request.text(),
          }
          : {},
      })
    }
    if (route === 'shelf' && request.method === 'GET') {
      return Response.json(await desk.shelf(caller))
    }
    if (route === 'book' && request.method === 'GET') {
      return Response.json(
        shown(await desk.owned(url.searchParams.get('id'), caller)),
        { headers: { 'cache-control': 'private, no-store' } },
      )
    }
    if (route === 'file' && request.method === 'GET') {
      let book = await desk.owned(url.searchParams.get('id'), caller)
      let document = book.book_prepared?.document,
        blob = identifier(url.searchParams.get('blob'))
      let files = document
        ? [
          document.interior.blob,
          document.cover.blob,
          ...document.pages.map((p) => p.blob),
        ]
        : []
      if (!files.includes(blob)) {
        throw new Refusal('That book isn’t available.', 403)
      }
      return await env.APP.fetch('/pay/artifacts/' + blob)
    }
    if (route === 'upload' && request.method === 'POST') {
      let role = url.searchParams.get('role')
      if (role !== 'pdf' && role !== 'cover') {
        throw new Refusal('Choose what this file is.')
      }
      let id = url.searchParams.get('id')
      await desk.owned(id, caller)
      if (Number(request.headers.get('content-length')) > STUDIO_MOST) {
        throw new Refusal(TOO_LARGE, 413)
      }
      let bytes = new Uint8Array(await request.arrayBuffer())
      if (!bytes.length) throw new Refusal('That file is empty.')
      if (bytes.length > STUDIO_MOST) throw new Refusal(TOO_LARGE, 413)
      let name = url.searchParams.get('name') || role
      principal(caller)
      let blob = await stored(
        env.APP,
        { person: caller.person ?? undefined, via: caller.via ?? undefined },
        bytes,
        kind(role, bytes),
        name,
      )
      return Response.json(
        await desk.attach(id, role, { blob, name }, caller),
      )
    }
    if (request.method !== 'POST') {
      throw new Refusal('Use the controls on this page.', 405)
    }
    let value: Record<string, unknown>
    try {
      value = await request.json()
    } catch {
      throw new Refusal('Send the form again.')
    }
    let result
    if (route === 'share-preview' || route === 'revoke-preview') {
      if (request.headers.get('origin') !== root(request).origin) {
        throw new Refusal('Open the studio to change a preview link.', 403)
      }
      let book = await desk.owned(value.id, caller)
      if (route === 'share-preview') {
        result = { key: await createPreview(db, book) }
      } else {
        await revokePreview(db, book)
        result = { key: null }
      }
      return Response.json(result, {
        headers: { 'cache-control': 'private, no-store' },
      })
    }
    if (route === 'save') result = shown(await desk.save(value, caller))
    else if (route === 'prepare') result = await desk.prepare(value.id, caller)
    else if (route === 'preparation') {
      result = await desk.preparation(value.id, caller)
    } else if (route === 'quote') {
      result = await desk.quote(value.id, value, caller)
    } else if (route === 'quoting') {
      result = await desk.quoting(value.id, caller)
    } else if (route === 'purchase') {
      result = await desk.purchase(value.id, value.shipping, caller)
    } else if (route === 'progress') {
      result = await desk.progress(value.id, caller)
    } else if (route === 'cancel') result = await desk.cancel(value.id, caller)
    else return new Response('Not found', { status: 404 })
    return Response.json(result)
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    if (
      (route === 'prepare' || route === 'preparation') && error.status === 422
    ) {
      await reportRefusal(env.APP, request, route, error)
    }
    return Response.json({ error: error.message }, {
      status: error.status,
      headers: { 'cache-control': 'private, no-store' },
    })
  }
}
