import { token } from '@yaks/graph'
import type { Manifest } from '@yaks/print/document'
import { identifier, Refusal, type Store, store, was } from '@yaks/store'
import { root } from '@yaks/store/request'
import { h } from 'preact'
import { previewPath } from './preview-links.ts'
import { bookPage, Preview } from './preview-view.ts'
import { Desk } from './site/parts.ts'
import { note } from './site/note.ts'
import { type Book, revision } from './source.ts'
import type { Environment } from './worker.ts'

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow, noarchive',
}
let uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

export let previewBook = async (
  db: Store,
  id: unknown,
): Promise<Book | undefined> => {
  let [book] = await db.query<Book>(
    `.entity.eid=${
      identifier(id)
    }&.book_source&.doc&?book_prepared&?book_preview`,
  )
  return book
}

/** Keep the same link while its owner publishes another prepared edition. */
export let createPreview = async (db: Store, book: Book): Promise<string> => {
  let prepared = book.book_prepared, prior = book.book_preview
  if (!prepared || prepared.source !== revision(book)) {
    throw new Refusal('Prepare the book before sharing its preview.')
  }
  let document = prepared.document.id
  if (prior?.key && prior.document === document) return prior.key
  let key = prior?.key ?? crypto.randomUUID()
  let kept = await db.guarded([{
    entity: book.entity,
    book_preview: { key, document },
    $was: {
      ...was(book, ['book_prepared']),
      book_preview: { key: prior ? token(prior.key) : null },
    },
  }])
  if (kept) return key
  let current = (await previewBook(db, book.entity.eid))?.book_preview
  if (current?.key && current.document === document) return current.key
  throw new Refusal(
    'The book changed. Open it again to share its preview.',
    409,
  )
}

export let revokePreview = async (db: Store, book: Book) => {
  let key = book.book_preview?.key
  if (key) {
    await db.guarded([{
      entity: book.entity,
      book_preview: null,
      $was: { book_preview: { key: token(key) } },
    }])
  }
}

/** The key can read the shared page images for exactly one saved book.
 * Given the `edition` the asker expects, its pages are read beside the key
 * rather than after it, and kept only if the key shares that edition. */
export let readPreview = async (
  db: Store,
  key: string,
  edition?: string | null,
) => {
  if (!uuid.test(key)) return null
  let pages = (id: string) =>
    db.query<{ print_document?: { manifest: Manifest } }>(
      `.entity.eid=${id}&.print_document`,
    ).then(([row]) => row?.print_document?.manifest)
  let expected = edition && uuid.test(edition) ? pages(edition) : undefined
  let [book] = await db.query<
    Pick<Book, 'book_preview'> & { book_source?: object; custom_book?: object }
  >(
    `.book_preview.key=${key}&?book_source&?custom_book`,
  )
  let id = (book?.book_source || book?.custom_book) &&
    book.book_preview?.document
  if (!id || !uuid.test(id)) {
    await expected?.catch(() => undefined)
    return null
  }
  if (expected && id !== edition) await expected.catch(() => undefined)
  let manifest = await (id === edition ? expected! : pages(id))
  return manifest
    ? { id: key, title: manifest.title, document: { ...manifest, id } }
    : null
}

// A page's picture, at `width` and cut to `crop` when they are asked for:
// resized and cropped by the platform, so a phone or a receipt loads what it
// shows. Asked for within an edition, it never changes, so the browser keeps
// it.
let picture = async (
  request: Request,
  env: Environment,
  document: Manifest,
  index: string,
  sized: URLSearchParams,
  kept: boolean,
) => {
  let page = /^\d+$/.test(index) ? document.pages[Number(index)] : undefined
  let width = sized.get('width'), crop = sized.get('crop')
  if (
    !page || width !== null && !/^\d+$/.test(width) ||
    crop !== null && (width === null || !/^[\d.,]+$/.test(crop))
  ) {
    return new Response(null, { status: 404, headers })
  }
  let asked = new URLSearchParams()
  if (width !== null) asked.set('width', width)
  if (crop !== null) asked.set('crop', crop)
  let file = await env.APP.fetch(
    `/pay/artifacts/${encodeURIComponent(page.blob)}` +
      (asked.size ? `?${asked}` : ''),
  )
  let type = file.headers.get('content-type')?.split(';')[0]
  if (!file.ok || !type || !/^image\/(?:png|jpeg|webp)$/.test(type)) {
    await file.body?.cancel()
    return new Response(null, { status: 404, headers })
  }
  let head = request.method === 'HEAD'
  if (head) await file.body?.cancel()
  return new Response(head ? null : file.body, {
    headers: {
      ...headers,
      ...kept && { 'cache-control': 'private, max-age=31536000, immutable' },
      'content-type': type,
      'x-content-type-options': 'nosniff',
    },
  })
}

export let previewDoor = async (request: Request, env: Environment) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers })
  }
  let params = new URL(request.url).searchParams
  let key = params.get('book') ?? '', index = params.get('page')
  let edition = params.get('edition')
  let base = root(request).href, head = request.method === 'HEAD'
  // The page's file is read beside the preview's rows.
  let shown = index === null && !head ? bookPage(env.FILES, base) : null
  let preview = await readPreview(store(env.APP), key, edition)
  if (!preview || edition !== null && edition !== preview.document.id) {
    return new Response(
      head || index !== null ? null : note(
        base,
        'Book preview unavailable',
        h('p', {}, 'Ask the person who sent the link for a new one.'),
      ),
      {
        status: index === null ? 410 : 404,
        headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
      },
    )
  }
  if (index !== null) {
    return picture(
      request,
      env,
      preview.document,
      index,
      params,
      edition !== null,
    )
  }
  let at = new URL(previewPath(key), base)
  at.searchParams.set('edition', preview.document.id)
  return new Response(
    shown && await shown(
      `${preview.title} · PrintBound`,
      h(
        Desk,
        { id: 'main', mod: 'book' },
        h(Desk.Head, {}, h(Desk.Title, {}, preview.title)),
        h(Preview, { at: at.href, document: preview.document }),
      ),
    ),
    { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } },
  )
}
