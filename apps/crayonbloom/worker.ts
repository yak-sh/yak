import { renderToString } from 'preact-render-to-string'
import { collection } from './collection.ts'
import { gallery } from './gallery.ts'
import { bookFile } from './files.ts'
import { checked, type Story, story } from './story.ts'
import { printable, printableRequest, sheet } from './printable.ts'
import { photoDoor, photoScope, referenceReady } from '@yaks/print/photos'
import { sparkDoor } from '@yaks/print/spark'
import { REFUND } from '@yaks/print/refund-offer'
import {
  changePhotos,
  checkPhotos,
  coverPhotos,
  finishPhotos,
  original,
} from './photos.ts'
import { APPROVE } from './approve.ts'
import { discard } from './discard.ts'
import { drawings } from './drawings.ts'
import { type Binding, identifier, Refusal, store, was } from '@yaks/store'
import { who } from '@yaks/store/caller'
import { relative, root } from '@yaks/store/request'
import { keep, preview, put, puzzle, settings } from './generation.ts'
import { printer, printing, seller } from './printing.ts'
import type { Environment as Printing } from '@yaks/print/runtime'
import { answer, approval, ask } from './approval.ts'
import { styleNamed, summary } from './assistant.ts'
import { publicPage } from './public.ts'
import { legacyPage } from './legacy.ts'
import { receive, send } from './chat.ts'
import { type Book, fingerprint, type Page } from './model.ts'
import { styleLinks, stylesheets } from './look/links.ts'
import { type Place, placed } from './pages/chrome.ts'
import { galleryPage } from './pages/gallery.ts'
import { home } from './pages/home.ts'

/** The worker's bindings: its graph and Lulu connection (@yaks/print), the
 * draft desk and its released files. */
export type Env = Printing & { APP: Binding; STORE: Binding; FILES: Binding }
let path = (request: Request) => new URL(request.url).pathname
let reply = (value: unknown) =>
  Response.json(value ?? { ok: true }, {
    headers: { 'cache-control': 'private, no-store' },
  })
let replyError = (error: Refusal) =>
  Response.json({ error: { message: error.message } }, {
    status: error.status,
    headers: { 'cache-control': 'private, no-store' },
  })
// The editor polls while pages draw. Keep builder instructions and
// references in the store, sending the parent's own words and progress.
let editorAt = (place: Place) => (book: Book) => ({
  chat: {
    lines: (book.book_chat?.lines ?? []).map((line) => ({
      ...line,
      photos: line.photos.filter((id) => book.book_photos?.photos?.includes(id))
        .map((id) =>
          place.at('/studio/reference?id=' + book.entity.eid + '&photo=' + id)
        ),
    })),
    pending: !!book.book_chat?.pending,
    error: book.book_chat?.error,
  },
  sheet: book.character_art?.input === fingerprint(book)
    ? book.character_art.blob
    : undefined,
  entity: book.entity,
  doc: book.doc,
  coloring_book: book.coloring_book,
  page_drawing: book.page_drawing,
  page_failed: book.page_failed,
  gallery_consent: book.gallery_consent,
  photos: book.book_photos && { count: book.book_photos.photos?.length ?? 0 },
  book_print_preparation: book.book_print_preparation,
  book_print_review: book.book_print_review,
  book_print_quote: book.book_print_quote,
  book_print_receipt: book.book_print_receipt,
})
let leaf = (page: Page) => ({
  entity: page.entity,
  coloring_page: page.coloring_page,
  artwork: page.artwork,
  page_drawing: page.page_drawing,
  page_failed: page.page_failed,
})
let file = (env: Env, name: string) => env.FILES.fetch('/' + name)
// The fonts, home page art, marks and browser scripts a visitor may read.
let STATIC =
  /^\/(look\/fonts\/[\w-]+\.ttf|art\/[\w/-]+\.(png|webp)|(icon|favicon|wordmark|art\/crayonbloom-flower)\.svg|bloom\.js|(studio|zoom)\.ts)$/

// The shell says whether a person is signed in, so the studio offers the
// sign-in only to a visitor who is not.
let studio = async (env: Env, place: Place, signed: boolean) => {
  let shell = await file(env, 'studio.html')
  if (!shell.ok) return shell
  let headers = new Headers(shell.headers)
  headers.delete('content-length')
  headers.delete('etag')
  headers.set('cache-control', 'private, no-store')
  return new Response(
    (await shell.text()).replace(
      '<!--stylesheets-->',
      renderToString(styleLinks(place)),
    ).replace('<div id="app">', signed ? '<div id="app" data-signed>' : '$&'),
    { status: shell.status, headers },
  )
}
export let fetchApp = async (request: Request, env: Env): Promise<Response> => {
  let address = request.url
  request = relative(request)
  let url = new URL(request.url)
  if (url.pathname === '/service/spark') return sparkDoor(request, env.APP)
  // The print steps the platform runs for this app (@yaks/print/rules.json).
  if (
    /^\/service\/(step|quote_step|prepare_step|reconcile|refund_offer)$/.test(
      url.pathname,
    )
  ) {
    let [{ printService }, { runtime }] = await Promise.all([
      import('@yaks/print/service'),
      import('@yaks/print/runtime'),
    ])
    return await printService(
      request,
      await runtime(env, seller(root(request), '')),
    ) ?? new Response('Not found', { status: 404 })
  }
  if (url.pathname === '/' + REFUND) {
    let { refund } = await import('./refund.ts')
    return await refund(request, env)
  }
  let db = store(env.APP), caller = who(request)
  let requirePhotos = async () => {
    if (!await referenceReady(env.APP)) {
      throw new Refusal(
        'Photo uploads are temporarily unavailable. Try again later.',
        503,
      )
    }
  }
  if (url.pathname.startsWith('/photos/')) {
    try {
      if (request.method !== 'DELETE') await requirePhotos()
      return await photoDoor(request, env.APP, url.pathname.slice(1))
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return replyError(error)
    }
  }
  let old = await legacyPage(
    request,
    db,
    {
      owner: caller.person ?? undefined,
      via: caller.via ?? undefined,
    },
    undefined,
    {
      asset: (blob) => env.APP.fetch('/pay/artifacts/' + blob),
      printable: async (art, title) =>
        sheet(env.APP, (await settings(db)).font, art, title),
    },
  )
  if (old) return old
  let published = await publicPage(request, env)
  if (published) return published
  let place = placed(address, url.pathname)
  // A whole address, for an answer read away from the page.
  let link = (path: string) => new URL(place.at(path), address).href
  if (['GET', 'HEAD'].includes(request.method)) {
    if (place.path == '/') {
      return home(place, await referenceReady(env.APP).catch(() => false))
    }
    if (
      place.path == '/studio' ||
      /^\/studio\/(new(?:\/[a-f0-9-]{36})?|book\/[a-f0-9-]{36})\/?$/i
        .test(place.path)
    ) return studio(env, place, !!caller.person)
    if (place.path == '/gallery') {
      return galleryPage(place, await gallery(db, env.APP).list())
    }
    let name = place.path.slice(1)
    if (stylesheets.includes(name) || STATIC.test(place.path)) {
      return file(env, name)
    }
  }
  let action = path(request).split('/studio/')[1] ??
    (path(request).endsWith('/free_pages/resume') ? 'resume_free' : null)
  if (!action) return new Response('Not found', { status: 404 })
  try {
    if (action === 'gallery') return reply(await gallery(db, env.APP).list())
    if (action === 'file') {
      return await bookFile(db, env.APP, caller, url.searchParams)
    }
    if (action === 'gallery_file') {
      return await gallery(db, env.APP).file(
        identifier(url.searchParams.get('id')),
        url.searchParams.get('width'),
      )
    }
    if (action === 'approval') {
      if (
        request.method !== 'POST' || !request.headers.get('x-yak-command-call')
      ) throw new Refusal('A workflow step is required.', 403)
      return reply(ask((await request.json()).binding, root(request)))
    }
    if (action === 'drafts') {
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
    let editor = editorAt(place)
    let runtime = await settings(db)
    // Art made for a book is kept for the book's customer, whoever asked.
    let customer = ({ coloring_book: b }: Book) => ({
      person: b.owner ?? null,
      via: b.via ?? null,
    })
    let engine = drawings(db, {
      photos: (book) => coverPhotos(env.APP, book),
      puzzle: (book, { coloring_page: page }) =>
        puzzle(env.APP, customer(book), runtime)(
          page.activity,
          book.coloring_book.age,
          book.coloring_book.prompt,
          page.seed,
        ),
      ...runtime.preview
        ? {
          preview: (book, input, wrap) =>
            preview(env.APP, customer(book))(input, wrap),
        }
        : {},
    })
    let press = printing(
      db,
      env.APP,
      (book) =>
        printer(
          env,
          request,
          seller(new URL(place.at('/'), address), book.entity.eid),
        ),
      engine.cover,
    )
    if (action === 'resume_free') {
      let saved = (await engine.shelf(caller)).find((b) =>
        b.coloring_book.mode === 'free'
      )
      let base = new URL(request.headers.get('x-yak-address') ?? request.url)
      base.pathname = base.pathname.replace(/free_pages\/resume$/, 'studio')
      base.hash = saved ? 'book/' + saved.entity.eid : 'new'
      return Response.redirect(base.toString(), 303)
    }
    if (action === 'settings') {
      let styles = await db.query('.coloring_style&?doc')
      let scope = await referenceReady(env.APP)
        ? photoScope(request)
        : undefined
      return reply({
        preview: runtime.preview,
        photos: !!scope,
        photoScope: scope,
        styles: styles.map(({ entity, doc }) => ({ entity, doc })),
      })
    }
    if (action === 'collection') {
      return reply(await collection(db, engine).list(caller))
    }
    if (action === 'shelf') {
      return reply((await engine.shelf(caller)).map((book) => ({
        entity: book.entity,
        doc: { title: book.doc.title },
        coloring_book: {
          prompt: book.coloring_book.prompt || book.book_chat?.lines[0]?.body ||
            '',
          mode: book.coloring_book.mode,
        },
        book_print_review: book.book_print_review && {},
        book_print_receipt: book.book_print_receipt && {},
      })))
    }
    if (action === 'review') {
      let book = await engine.owned(url.searchParams.get('id'), caller)
      return reply({
        revision: book.book_print_review?.revision,
        approval: await approval(db, book),
      })
    }
    if (action === 'reference') {
      let book = await engine.owned(url.searchParams.get('id'), caller)
      return await original(
        env.APP,
        book,
        identifier(url.searchParams.get('photo')),
      )
    }
    if (action === 'book') {
      let book = await engine.owned(url.searchParams.get('id'), caller)
      if (book.book_chat?.pending) {
        await receive(db, engine, book, runtime.preview)
        book = await engine.owned(book.entity.eid, caller)
      }
      await Promise.all([press.quoting(book), press.progress(book)])
      return reply({
        book: { ...editor(book), approval: await approval(db, book) },
        pages: (await engine.pages(book)).map(leaf),
      })
    }
    if (action === 'printable') {
      let book = await engine.owned(url.searchParams.get('id'), caller),
        page = (await engine.pages(book)).find((p) =>
          p.entity.eid === identifier(url.searchParams.get('page'))
        )
      if (!page) throw new Refusal('That page is not available.', 403)
      return await printableRequest(db, env.APP, book, page, place)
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
    if (action === 'save') {
      return reply(editor(await engine.save(value, caller)))
    }
    if (action === 'make') {
      let script = checked({ pages: value.story as Story['pages'] })
      let saved = await engine.save(
        {
          title: value.title,
          prompt: value.idea,
          mode: 'story',
          age: value.age,
          style: await styleNamed(db, value.style),
          character: value.character,
          personalization: value.name,
          dedication: value.dedication,
        },
        caller,
        script,
      )
      let { book, pages } = await engine.draw(saved.entity.eid, caller)
      return reply(summary(book, pages, link, null))
    }
    if (action === 'books') {
      return reply(
        (await engine.shelf(caller)).map((book) => ({
          book: book.entity.eid,
          title: book.doc.title,
          studio: link('/studio/book/' + book.entity.eid),
        })),
      )
    }
    if (action === 'printable_step') {
      if (!request.headers.get('x-yak-command-call')) {
        throw new Refusal('A saved continuation is required.', 403)
      }
      let [job] = await db.query(
        `.entity.eid=${identifier(value.job)}&?printable_job`,
      )
      let saved = job?.printable_job as {
        book: string
        page: string
        input: string
      } | undefined
      if (!saved) {
        throw new Refusal('This printable job is not available.', 403)
      }
      let [parent] = await db.query(
        `.entity.eid=${saved.book}&?coloring_book`,
      ) as Book[]
      // A deleted book has no page left to print: the job is over.
      let page = parent?.coloring_book &&
        (await engine.pages(parent)).find((p) => p.entity.eid === saved.page)
      if (!page?.artwork || page.artwork.hash !== saved.input) {
        await db.apply([{ entity: job.entity, call: null, wake: null }])
        return reply({ superseded: true })
      }
      let owner = {
        person: parent.coloring_book.owner,
        via: parent.coloring_book.via,
      }
      let output = await printable(env.APP, runtime, parent, page)
      let bytes = new Uint8Array(await output.arrayBuffer())
      let stored = await put(env.APP, owner, bytes, 'application/pdf')
      await db.apply([{
        entity: page.entity,
        page_printable: { blob: stored.blob, input: saved.input },
        page_printable_job: null,
        $was: was(page, ['artwork']),
      }, { entity: job.entity, call: null, wake: null }])
      return reply({ ok: true })
    }
    // The drawing workflow's own calls (seed.json): a parent's ask to brief
    // the builders on, and a builder's take to check or keep.
    if (action === 'brief' || action === 'keep') {
      if (!request.headers.get('x-yak-command-call')) {
        throw new Refusal('A drawing workflow step is required.', 403)
      }
      return reply(
        action === 'brief'
          ? await engine.brief(identifier(value.book), identifier(value.ask))
          : await keep(db, env.APP, identifier(value.take)),
      )
    }
    if (action === 'outline') {
      return reply((await engine.outline(value.id, caller)).map(leaf))
    }
    if (
      action === 'draw' || action === 'retry' || action === 'retry_character'
    ) {
      await checkPhotos(env.APP, await engine.owned(value.id, caller))
      if (action === 'retry') await engine.retry(value.id, value.page, caller)
      if (action === 'retry_character') {
        await engine.retrySheet(value.id, caller)
      }
      let { book, pages, complete } = await engine.draw(value.id, caller)
      return reply({ book: editor(book), pages: pages.map(leaf), complete })
    }
    if (action === 'edit') {
      return reply(await engine.edit(value.id, value.page, value, caller))
    }
    if (action === 'move') {
      return reply(
        await engine.move(value.id, value.page, Number(value.delta), caller),
      )
    }
    if (action === 'puzzle') {
      return reply(
        await engine.addPuzzle(value.id, String(value.activity), caller),
      )
    }
    if (action === 'consent') {
      return reply(
        await engine.consent(value.id, value.agree === true, caller),
      )
    }
    let book = await engine.owned(value.id, caller)
    if (
      action === 'chat' ||
      action === 'story' && (book.book_chat || book.book_photos)
    ) {
      if (value.references || book.book_photos?.photos?.length) {
        await requirePhotos()
      }
      let suggesting = action === 'story'
      await send(
        db,
        env.APP,
        book,
        await engine.pages(book),
        caller,
        suggesting
          ? { message: 'Suggest a complete coloring book story from our idea.' }
          : value,
        runtime.preview,
      )
      // The studio reopens the book and follows the reply in the transcript.
      return reply(
        suggesting
          ? { pending: false }
          : editor(await engine.owned(value.id, caller)),
      )
    }
    if (action === 'retry_sheet') {
      await checkPhotos(env.APP, book)
      await engine.retrySheet(value.id, caller)
      return reply(editor(await engine.owned(value.id, caller)))
    }
    if (action === 'photos') {
      if (value.references !== null) await requirePhotos()
      await changePhotos(db, env.APP, book, caller, value.references)
      return reply(editor(await engine.owned(value.id, caller)))
    }
    if (action === 'story') return reply(await story(db, runtime)(book))
    if (action === 'approve') {
      let result = await answer(db, book, value.choice, value.decision)
      if (result.choice === APPROVE) await finishPhotos(db, env.APP, book)
      return reply(result)
    }
    if (action === 'delete') {
      await discard(db, env.APP, book, () => press.progress(book))
      return reply(null)
    }
    if (action === 'quoting') return reply(await press.quoting(book))
    if (action === 'progress') return reply(await press.progress(book))
    if (action === 'cancel') {
      return reply(await press.cancel(book, value.order))
    }
    if (action === 'assemble') {
      return reply(
        await collection(db, engine).assemble(book, value.pages, caller),
      )
    }
    let pages = await engine.pages(book)
    if (action === 'status') {
      await Promise.all([press.quoting(book), press.progress(book)])
      return reply(summary(book, pages, link, await approval(db, book)))
    }
    if (action === 'prepare') return reply(await press.prepare(book, pages))
    if (action === 'preparation') {
      return reply(await press.preparation(book, pages))
    }
    if (action === 'quote') return reply(await press.quote(book, pages, value))
    if (action === 'purchase') {
      return reply(await press.purchase(book, pages, value.quote))
    }
    return new Response('Not found', { status: 404 })
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    return replyError(error)
  }
}

export default { fetch: fetchApp }
