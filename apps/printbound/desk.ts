/** The studio's desk at work: it opens the shelf or the book the address
 * names, saves a book's words a moment after they are typed, prepares it,
 * asks what sending it costs and buys it, through the studio's door
 * (`./studio/<name>`, ./storefront.ts). What it draws is ./sheets.ts.
 *
 * A form on the desk is the browser's own, never a copy of it in state: the
 * draft desk (./recovery.js) binds its fields and writes what it kept into
 * them, and a save reads them as they stand. So a draw sets a sheet's fields,
 * afresh each time, and nothing between two draws touches them.
 *
 * @module
 */

import { type ComponentChild, Fragment, h, render } from 'preact'
import { Book, type Does, type Row, Said, Shelf } from './sheets.ts'
import type { router } from '@yaks/client/router'
import { previewPath } from './preview-links.ts'

type Typed = Record<string, unknown>
type Asked = <T = unknown>(name: string, value?: object) => Promise<T>

/** The draft desk's hold on the forms drawn: `bind` keeps a form's fields
 * under a place, `unbind` lets go of every one. */
export type Recovering = {
  bind: (form: Element, place: string) => void
  unbind: () => void
}

/** What the desk takes from the page it runs in. */
export type Page = {
  fetch: (
    url: URL,
    init?: RequestInit,
  ) => Promise<Pick<Response, 'ok' | 'json'>>
  location: Pick<Location, 'href' | 'assign'>
  routes: Pick<ReturnType<typeof router>, 'go' | 'start'>
  /** the draft desk, opened over the studio's door (./recovery.js) */
  recovery: (
    request: Asked,
    report: (error: Error) => void,
  ) => Promise<Recovering>
  /** a form's fields as they stand; the browser's FormData by default */
  read?: (form: HTMLFormElement) => Typed
  /** set a timer, returning what cancels it; setTimeout by default */
  after?: (ms: number, run: () => void) => () => void
}

let KEPT = 'That didn’t go through. Your text is still here.'
let RETRY = 'Your draft is saved. Choose Preview my book to try again.'
class PreparationError extends Error {}
/** How long after a typed word its save is sent, in ms. */
let PACE = 400
/** How long a book being prepared waits to be asked after again, in ms. */
let POLL = 1000

let fields = (form: HTMLFormElement): Typed =>
  Object.fromEntries(new FormData(form))

let timer = (ms: number, run: () => void) => {
  let set = setTimeout(run, ms)
  return () => clearTimeout(set)
}

// Ask the studio's door, posting `value` where there is one. A refusal
// throws its words.
let asking =
  (fetch: Page['fetch'], base: string): Asked => async (name, value) => {
    let response = await fetch(
      new URL('./studio/' + name, base),
      value
        ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(value),
        }
        : {},
    )
    if (response.ok) return await response.json()
    let body = await response.json().catch(() => null)
    let message = typeof body?.error === 'string'
      ? body.error
      : body?.error?.message
    if (name === 'prepare' || name === 'preparation') {
      throw new PreparationError(message || RETRY)
    }
    throw new Error(message || KEPT)
  }

// Signing in comes back to the book that is open, wherever the studio has
// moved since its page was drawn.
let returning = (document: Document, location: Page['location']) => {
  let account = document.querySelector<HTMLAnchorElement>('[data-account]')
  account?.addEventListener('click', () => {
    let login = new URL(account.href)
    login.searchParams.set('return', location.href)
    account.href = login.href
  })
}

/** Start the desk in `root`, and resolve once its first page is drawn. */
export let start = async (root: Element, page: Page) => {
  let { location, routes } = page
  let after = page.after ?? timer, read = page.read ?? fields
  let request = asking(page.fetch, root.ownerDocument.baseURI)
  returning(root.ownerDocument, location)

  let book: Row | null = null, pageId: string | null = null, opening = 0
  let view = '', replacing = false
  let address = (path: string) => {
    replacing = true
    try {
      routes.go('studio/' + path, { replace: true })
    } finally {
      replacing = false
    }
  }
  let recovering: Recovering

  // The sheet is the one node from its draw to the next, so a line said in
  // between repaints the line alone and leaves every field as typed.
  // preact draws beside what it did not draw, so the page's placeholder is
  // cleared before the first.
  let sheet: ComponentChild = null, drawn = 0
  let silent = { text: '', bad: false, sendBook: false }, said = silent
  let blank = true
  let paint = () => {
    if (blank) root.replaceChildren()
    blank = false
    render(h(Fragment, {}, sheet, h(Said, said)), root)
  }
  let tell = (text: string, bad = false, sendBook = false) => {
    said = { text, bad, sendBook }
    paint()
  }
  let fail = (error: Error) =>
    tell(error.message, true, error instanceof PreparationError)
  let show = (next: ComponentChild) => {
    sheet = next
    paint()
  }

  let form = (name: string) =>
    root.querySelector<HTMLFormElement>(`[data-${name}]`)
  let draw = () => {
    recovering.unbind()
    show(h(Book, { key: ++drawn, book, on }))
    recovering.bind(form('source')!, 'book:' + pageId)
    let destination = form('destination')
    if (destination) recovering.bind(destination, 'shipping:' + pageId)
  }
  let shelve = (rows: Row[]) => {
    recovering.unbind()
    pageId = null
    show(h(Shelf, { key: ++drawn, rows }))
  }
  let place = (id: string, row: Row | null) => {
    pageId = id
    book = row
    draw()
  }

  let freshId = () => {
    let id = view.split('/')[1]
    if (!/^[a-f0-9-]{36}$/i.test(id ?? '')) {
      id = crypto.randomUUID()
      address('new/' + id)
    }
    return id
  }

  // Saves go one at a time, each sending the fields as they stood when it
  // was asked for, under the book they were typed in.
  let queued: Promise<unknown> = Promise.resolve()
  let save = (): Promise<Row> => {
    let input = read(form('source')!), id = pageId, existing = book?.entity.eid
    let kept = queued.catch(() => {}).then(async () => {
      let saved = await request<Row>('save', {
        ...input,
        ...(existing ? { id } : { draft: id }),
      })
      if (pageId === id) {
        book = saved
        if (view.startsWith('new/')) {
          address('book/' + id)
        }
        tell('Saved.')
      }
      return saved
    })
    queued = kept
    return kept
  }

  // The save a typed word is owed, until it is sent or something sends first.
  let paced: (() => void) | null = null
  let drop = () => {
    paced?.()
    paced = null
  }
  let typed = () => {
    drop()
    tell('Saving…')
    paced = after(PACE, () => {
      paced = null
      save().catch(fail)
    })
  }

  // The latest opening wins: an answer that arrives after a newer one was
  // asked for is dropped.
  let open = async () => {
    let turn = ++opening
    if (paced && form('source')) {
      drop()
      save().catch(fail)
    }
    if (view === 'new' || view.startsWith('new/')) {
      return place(freshId(), null)
    }
    let id = view.startsWith('book/') ? view.slice(5) : null
    let answered = await (id
      ? request<Row>('book?id=' + encodeURIComponent(id))
        .then((row) => () => place(id, row))
      : request<Row[]>('shelf').then((rows) => () => shelve(rows)))
    if (turn === opening) answered()
  }

  // Asks after what the book is waiting on until it is done, then draws the
  // book with it and stops saying it is waiting.
  let awaiting = (name: string) => {
    let ask = async (id: string): Promise<void> => {
      let result = await request<{ pending?: boolean }>(name, { id })
      if (result?.pending) {
        after(POLL, () => ask(id).catch(fail))
        return
      }
      if (pageId !== id) return
      said = silent
      await open()
    }
    return ask
  }
  let preparation = awaiting('preparation'), quoting = awaiting('quoting')

  let sent =
    (send: (form: HTMLFormElement) => Promise<unknown>) =>
    async (event: Event) => {
      event.preventDefault()
      drop()
      try {
        await send(event.currentTarget as HTMLFormElement)
      } catch (error) {
        fail(error as Error)
      }
    }
  // A pressed button waits for what it asked before it can be pressed again.
  let pressed = (act: () => Promise<unknown>, saveDraft = false) =>
  async (
    event: Event,
  ) => {
    let button = event.currentTarget as HTMLButtonElement
    button.disabled = true
    let typed = paced !== null
    drop()
    try {
      if (saveDraft && typed) await save()
      await act()
    } catch (error) {
      fail(error as Error)
    } finally {
      button.disabled = false
    }
  }
  let acted = (name: string) =>
    pressed(async () => {
      await request(name, { id: book!.entity.eid })
      await open()
    })
  let previewLink = (name: string, message: string) =>
    pressed(async () => {
      let id = book!.entity.eid
      await request(name, { id })
      if (pageId !== id) return
      await open()
      tell(message)
    }, true)

  // A chosen file is kept as the book's: the book is saved first, under the
  // file's name when it has no title yet.
  let upload = async (event: Event) => {
    let input = event.currentTarget as HTMLInputElement,
      file = input.files?.[0]
    if (!file) return
    drop()
    input.disabled = true
    try {
      let title = form('source')?.querySelector<HTMLInputElement>(
        '[name=title]',
      )
      if (title && !title.value.trim()) {
        title.value = file.name.replace(/\.[^.]+$/, '')
      }
      tell('Uploading ' + file.name + '…')
      let id = (await save()).entity.eid
      let response = await page.fetch(
        new URL(
          './studio/upload?' + new URLSearchParams({
            id,
            role: input.name,
            name: file.name,
          }),
          root.ownerDocument.baseURI,
        ),
        { method: 'POST', headers: { 'content-type': file.type }, body: file },
      )
      let body = await response.json()
      if (!response.ok) {
        throw new Error(body.error?.message ?? body.error ?? KEPT)
      }
      tell('Uploaded ' + file.name + '.')
      await open()
    } catch (error) {
      fail(error as Error)
    } finally {
      input.disabled = false
    }
  }

  let on: Does = {
    typed,
    keep: sent(save),
    // A chosen part changes what the book prints as and costs: it is saved
    // at once and the book drawn again with its price.
    formatted: async () => {
      drop()
      try {
        await save()
        await open()
      } catch (error) {
        fail(error as Error)
      }
    },
    upload,
    prepare: pressed(async () => {
      let id = (await save()).entity.eid
      let result = await request<{ pending?: boolean }>('prepare', { id })
      if (!result.pending) return open()
      tell('Laying out your pages…')
      await preparation(id)
    }),
    sharePreview: previewLink('share-preview', 'Preview link ready to share.'),
    revokePreview: previewLink('revoke-preview', 'Preview link revoked.'),
    copyPreview: () => {
      let key = book?.book_preview?.key
      if (!key) return
      let clipboard = root.ownerDocument.defaultView?.navigator.clipboard
      let failCopy = () =>
        tell('Open the shared preview to copy its address.', true)
      if (!clipboard) return failCopy()
      let at = new URL(previewPath(key), root.ownerDocument.baseURI)
      void clipboard.writeText(at.href).then(
        () => tell('Preview link copied.'),
        failCopy,
      )
    },
    quote: sent(async (form) => {
      let { quantity, ...address } = read(form)
      let id = book!.entity.eid
      await request('quote', { id, quantity: Number(quantity), address })
      tell('Getting the price and shipping options…')
      await quoting(id)
    }),
    // The level chosen from the quote is the one bought.
    purchase: sent(async (form) => {
      let { shipping } = read(form)
      let result = await request<{ checkout?: string }>('purchase', {
        id: book!.entity.eid,
        shipping,
      })
      if (result.checkout) location.assign(result.checkout)
      else await open()
    }),
    progress: acted('progress'),
    cancel: acted('cancel'),
  }

  recovering = await page.recovery(
    request,
    (error) => tell(error.message || String(error), true),
  )
  let initial: Promise<void> | undefined
  routes.start(({ path }) => {
    view = path.replace(/^studio\/?/, '')
    if (!replacing) return initial = open().catch(fail)
  })
  await initial
}
