/** The studio, running in a page: what the address names is read from the
 * worker and drawn (views.ts), and what a person types and presses is saved
 * through the worker's doors under `./studio/`. `studio/new/<id>` is a book
 * not saved yet, `studio/book/<id>` a saved one, and `studio` the shelf.
 *
 * A draw puts every field back to what is saved, so it happens only when a
 * read answers; between draws the fields are the person's, kept by the
 * draft desk (recovery.ts) and saved a moment after each keystroke. What
 * the page stands in (its document, address and network) is handed in as
 * `World`, so the same code runs on a document in a test. */
import { h, render } from 'preact'
import { placed } from '../pages/chrome.ts'
import type { Ask, Recovering, Typed } from '../recovery.ts'
import type { Book, Leaf, Settings } from './rows.ts'
import type { Chat } from './chat.ts'
import { Page, type Studio } from './views.ts'
import type { photoPicker } from '@yaks/print/photo-client'
import type { router } from '@yaks/client/router'

/** What a page stands in: a browser's own, and its draft desk. */
export type World =
  & Pick<
    typeof globalThis,
    'document' | 'location' | 'fetch' | 'FormData'
  >
  & {
    photoPicker: typeof photoPicker
    routes: Pick<ReturnType<typeof router>, 'href' | 'go' | 'start'>
    after?: (ms: number, run: () => void) => () => void
    recovery: (
      request: Ask,
      report: (error: unknown) => void,
    ) => Promise<Recovering>
  }

let later = (ms: number, run: () => void) => {
  let timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

let said = (error: unknown) => (error as Error).message || String(error)

/** Run the studio in `#app`, opening what the address names. An address
 * with `?prompt=` opens a new book on that idea and saves it at once. */
export let run = async (world: World): Promise<void> => {
  let { document, location, routes, fetch, FormData, after = later } = world
  let app = document.querySelector('#app')!
  app.replaceChildren()
  let $ = <T extends Element = HTMLElement>(selector: string) =>
    app.querySelector<T>(selector)
  let book: Book | null = null,
    pages: Leaf[] = [],
    settings: Settings | null = null,
    queued: Promise<unknown> = Promise.resolve(),
    saving: (() => void) | null = null,
    pageId: string | null = null,
    opening = 0,
    printing: (() => void) | undefined,
    watching: (() => void) | undefined,
    drafts: Promise<Recovering>,
    photos: {
      picker: ReturnType<typeof photoPicker>
      place: string
    } | undefined,
    recovering: Recovering
  let state: Studio = {
    place: placed(
      new URL(routes.href('studio'), location.href).href,
      '/studio',
    ),
    screen: 'opening',
    drawn: 0,
    signed: app.hasAttribute('data-signed'),
    settings,
    shelf: [],
    book,
    pages,
    idea: '',
    gather: null,
    discarding: null,
    notice: { text: '' },
  }
  let show = (next: Partial<Studio>) => {
    state = { ...state, ...next }
    render(h(Page, state), app)
  }
  let tell = (text: string) => show({ notice: { text } })
  let fail = (error: unknown) =>
    show({ notice: { text: said(error), negative: true } })
  let unsaved = () => {
    saving?.()
    saving = null
  }

  let view = '', replacing = false
  let address = (path: string) => {
    replacing = true
    try {
      routes.go('studio/' + path, { replace: true })
    } finally {
      replacing = false
    }
  }
  let freshId = () => {
    let id = view.split('/')[1]
    if (!/^[a-f0-9-]{36}$/i.test(id ?? '')) {
      id = crypto.randomUUID()
      address('new/' + id)
    }
    return id
  }
  let request: Ask = async (name, value) => {
    let response = await fetch(
      new URL('./studio/' + name, document.baseURI),
      value
        ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(value),
        }
        : {},
    )
    // An answer that is not JSON is a failure too, said the same way.
    let body = await (async () => await response.json())().catch(() => null)
    if (!response.ok || body == null) {
      throw new Error(
        typeof body?.error === 'string' ? body.error : body?.error?.message ||
          'That could not finish. Your saved pages are kept.',
      )
    }
    return body
  }
  let filled = (form: Element) =>
    Object.fromEntries(new FormData(form as HTMLFormElement))
  let save = (): Promise<Book> => {
    let input = filled($('[data-source]')!),
      id = pageId,
      existing = book?.entity.eid
    let saved = queued.catch(() => {}).then(async () => {
      let saved: Book = await request('save', {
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
    queued = saved
    return saved
  }
  let talking = (place: string): Chat => ({
    place,
    drafts: recovering.drafts,
    add: settings?.photos ? (files) => photos?.picker.add(files) : undefined,
    send: (text) => void send(text),
  })
  let send = async (message: string) => {
    let id = pageId, chat = state.chat, picker = photos?.picker
    if (!id || !chat || chat.sending || state.book?.chat?.pending) return
    show({ chat: { ...chat, sending: true, error: undefined } })
    try {
      let references = await picker?.value()
      if (pageId !== id) return
      if (!references && !message.trim()) {
        throw new Error(
          chat.add ? 'Add a photo or write a message.' : 'Write a message.',
        )
      }
      if (saving || !book) {
        unsaved()
        carry()
        await save()
      } else await queued
      let saved: Book = await request('chat', { id, message, references })
      if (chat.drafts.text(chat.place) === message) {
        chat.drafts.spend(chat.place)
      }
      if (references) await picker?.reset()
      if (pageId !== id) return
      book = saved
      show({ book, chat: talking(chat.place), notice: { text: '' } })
      watch(id)
    } catch (e) {
      if (pageId === id) show({ chat: { ...chat, error: said(e) } })
    }
  }
  /** Draw the book as it is saved, an unsaved one starting from `idea`. */
  let draw = (idea = '') => {
    recovering.unbind()
    let place = 'book:' + pageId
    let topic = place + ':chat'
    show({
      screen: 'book',
      chat: state.chat?.place === topic ? state.chat : talking(topic),
      drawn: state.drawn + 1,
      settings,
      book,
      pages,
      idea,
      gather: null,
    })
    if (photos?.place !== place) {
      photos?.picker.close()
      photos = undefined
      let host = $<HTMLElement>('[data-photos]')
      if (host && settings?.photoScope) {
        photos = {
          place,
          picker: world.photoPicker(
            host,
            state.place.at('/'),
            place,
            settings.photoScope,
          ),
        }
      }
    }
    recovering.bind($('[data-source]')!, place)
    recovering.field($<Typed>('[data-story-text]')!, place + ':body')
    for (let form of app.querySelectorAll<HTMLElement>('form[data-page]')) {
      recovering.bind(form, 'page:' + form.dataset.page)
    }
    let destination = $('[data-destination]')
    if (destination) recovering.bind(destination, 'shipping:' + pageId)
  }
  /** Carry the story into the idea's form, so one save sends both. */
  let carry = () => {
    let story = $<HTMLTextAreaElement>('[data-story-text]'),
      body = $<HTMLInputElement>('[data-source] [name=body]')
    if (story && body) body.value = story.value
  }
  let open = async (idea = '') => {
    let turn = ++opening
    state = { ...state, discarding: null }
    if (printing) {
      printing()
      printing = undefined
      state = { ...state, preparing: false, notice: { text: '' } }
    }
    if (saving != null && $('[data-source]')) {
      unsaved()
      carry()
      save().catch(fail)
    }
    let fresh = view === 'new' || view.startsWith('new/'),
      id = view.startsWith('book/') ? view.slice(5) : null
    let [desk, options, value] = await Promise.all([
      drafts,
      settings ?? request('settings'),
      fresh
        ? null
        : request(id === null ? 'shelf' : 'book?id=' + encodeURIComponent(id)),
    ])
    if (turn !== opening) return
    recovering = desk
    settings = options
    if (fresh) {
      pageId = freshId()
      book = null
      pages = []
      draw(idea)
      if (idea) {
        carry()
        await save().catch(fail)
      }
      return
    }
    if (id !== null) {
      pageId = id
      book = value.book as Book
      pages = value.pages
      draw()
      if (!book.approval) awaitDecision(turn)
      if (book.book_print_preparation) follow(id, 'preparation')
      else if (book.book_print_quote?.quote?.pending) follow(id, 'quoting')
      if (
        book.chat?.pending || book.page_drawing ||
        pages.some((p) => p.page_drawing)
      ) watch(id)
      return
    }
    recovering.unbind()
    photos?.picker.close()
    photos = undefined
    pageId = null
    show({
      screen: 'shelf',
      chat: undefined,
      drawn: state.drawn + 1,
      settings,
      shelf: value,
    })
  }
  // The preview can arrive before its decision. Update only the print
  // controls, keeping the current page's fields and unsaved edits.
  let checking: (() => void) | undefined
  let awaitDecision = (turn: number, delay = 500) => {
    checking?.()
    let review = state.book?.book_print_review
    if (!state.signed || !review?.revision || state.book?.approval?.choice) {
      return
    }
    checking = after(delay, async () => {
      if (turn !== opening || document.hidden) return
      try {
        let result = await request('review?id=' + pageId)
        if (
          turn !== opening || !state.book ||
          state.book.book_print_review !== review
        ) return
        if (result.revision !== review.revision) {
          tell(
            'The preview changed. Reopen your book to check the latest pages.',
          )
          return
        }
        if (!result.approval) {
          if (delay < 8000) awaitDecision(turn, Math.max(500, delay * 2))
          return
        }
        show({ book: { ...state.book, approval: result.approval } })
        let destination = $('[data-destination]')
        if (destination) recovering.bind(destination, 'shipping:' + pageId)
      } catch (error) {
        if (turn === opening) fail(error)
      }
    })
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.screen === 'book') awaitDecision(opening, 0)
  })
  /** Read the book again shortly, and keep on while it is being drawn;
   * `begun` reads once more for a drawing only just asked for. */
  let watch = (id: string, begun = false) => {
    watching?.()
    watching = after(1500, async () => {
      if (pageId !== id) return
      let current = watching
      try {
        let value = await request('book?id=' + id)
        if (pageId !== id || watching !== current) return
        let active = value.book.chat?.pending || value.book.page_drawing ||
          value.pages.some((p: Leaf) => p.page_drawing)
        // Preserve edits in the current form while background artwork finishes.
        if (
          !saving && !state.chat?.sending &&
          (!document.activeElement?.matches('input,textarea,select') ||
            document.activeElement.closest('[data-chat]'))
        ) {
          book = value.book
          pages = value.pages
          draw()
        } else if (state.book) {
          let { chat, sheet, page_drawing, page_failed } = value.book
          show({
            book: { ...state.book, chat, sheet, page_drawing, page_failed },
          })
        }
        if (active || begun) watch(id)
      } catch (e) {
        if (pageId !== id || watching !== current) return
        fail(e)
        if (state.book?.chat?.pending) watch(id)
      }
    })
  }
  let pollStory = async (id: string) => {
    let result = await request('story', { id })
    if (result.pending) {
      after(1000, () => pollStory(id).catch((e) => pageId === id && fail(e)))
      return
    }
    if (pageId === id) {
      tell('Your suggested story is saved. Edit anything before drawing.')
      await open()
    }
  }
  // A reopened book and a newly submitted job follow the same saved request.
  let follow = (id: string, job: 'preparation' | 'quoting') => {
    if (pageId !== id) return
    printing?.()
    let preparing = job === 'preparation'
    show({
      preparing,
      notice: {
        text: preparing
          ? 'Getting your book ready to review…'
          : 'Working out your price…',
      },
    })
    let check = async () => {
      let current = printing
      try {
        let result = await request(job, { id })
        if (printing !== current) return
        if (!result.pending) return open().catch(fail)
        printing = after(1000, check)
      } catch (error) {
        if (printing !== current) return
        printing = undefined
        show({
          preparing: false,
          notice: { text: said(error), negative: true },
        })
      }
    }
    printing = after(1000, check)
  }
  /** Make a book of a free page: a new coloring book holding its artwork. */
  let freebook = async () => {
    carry()
    let saved = await save(),
      original = await request('book?id=' + saved.entity.eid)
    let next = await request('save', {
      ...saved.coloring_book,
      title: saved.doc.title,
      body: '',
      mode: 'coloring',
    })
    await request('assemble', {
      id: next.entity.eid,
      pages: original.pages.filter((p: Leaf) => p.artwork).map((p: Leaf) =>
        p.entity.eid
      ),
    })
    routes.go('studio/book/' + next.entity.eid)
  }
  let attach = async (
    id: string,
    picker: ReturnType<typeof photoPicker> | undefined,
    required = false,
  ) => {
    let references = await picker?.value()
    if (!references) {
      if (required) throw new Error('Choose photos to save for this book.')
      return
    }
    if (!required && pageId === id && book?.photos?.count) {
      throw new Error(
        'Send the new photos in chat to add them or choose Replace photos to change the set.',
      )
    }
    let saved = await request('photos', { id, references })
    await picker!.reset()
    if (pageId === id) {
      book = saved
      show({ book })
    }
  }
  /** Delete the open book, then show the shelf without it. */
  let discard = async () => {
    let id = pageId!, title = book!.doc.title
    // What was just typed is saved first, so no save outlives the book.
    if (saving) {
      unsaved()
      carry()
      await save()
    } else await queued.catch(() => {})
    await request('delete', { id })
    // Another book may have been opened while this one was being deleted.
    if (pageId && pageId !== id) return
    // Nothing typed or polled for this book outlives it.
    unsaved()
    watching?.()
    watching = undefined
    printing?.()
    printing = undefined
    pageId = book = null
    show({ preparing: false, notice: { text: `Deleted “${title}”.` } })
    routes.go('studio', { replace: true })
  }
  /** Do what a pressed button names in `data-act`. */
  let act = async (button: HTMLButtonElement) => {
    let { act, page, kind } = button.dataset,
      id = pageId!,
      hadPages = pages.length > 0
    let picker = photos?.picker
    if (act === 'discard' || act === 'keep') {
      show({ discarding: act === 'discard' ? {} : null })
      // The pressed button is gone; keyboard focus goes to the safe one.
      $(act === 'discard' ? '[data-act=keep]' : '[data-act=discard]')
        ?.focus?.()
      return
    }
    if (act === 'delete') {
      try {
        return await discard()
      } catch (e) {
        // Said beside the press, not at the top of a long page.
        return pageId === id
          ? show({ discarding: { error: said(e) } })
          : fail(e)
      }
    }
    if (
      ['outline', 'draw', 'story', 'prepare', 'photos', 'remove_photos']
        .includes(act!)
    ) {
      carry()
      id = (await save()).entity.eid
    }
    if (act === 'remove_photos') {
      await request('photos', { id, references: null })
      return open()
    }
    if (
      ['draw', 'story', 'photos', 'retry', 'retry_character', 'prepare']
        .includes(act!)
    ) {
      await attach(id, picker, act === 'photos')
      if (act === 'photos') {
        tell('Your photos are saved for this book.')
        return
      }
    }
    if (act === 'progress' || act === 'cancel') {
      let receipt = await request(act, { id, order: button.dataset.order })
      if (state.book && pageId === id && receipt?.id) {
        show({ book: { ...state.book, book_print_receipt: { receipt } } })
      }
      return
    }
    if (act === 'choose') {
      let gather = await request('collection')
      if (pageId === id) show({ gather })
      return
    }
    if (act === 'freebook') return freebook()
    if (act === 'approve') {
      await request('approve', {
        id,
        choice: button.dataset.choice,
        decision: button.dataset.decision,
      })
      return open()
    }
    if (act === 'retry' && page) {
      await request('edit', { ...filled(button.closest('form')!), id, page })
    }
    if (act === 'draw' && !hadPages) await request('outline', { id })
    if (act === 'puzzle') await request('puzzle', { id, activity: kind })
    else if (act === 'up' || act === 'down') {
      await request('move', { id, page, delta: act === 'up' ? -1 : 1 })
    } else {
      let result = await request(act!, { id, page })
      if (act === 'story' && result.pending) {
        tell('Writing a suggestion from your saved idea…')
        return pollStory(id)
      }
      if (act === 'prepare' && result.pending) {
        return follow(id, 'preparation')
      }
    }
    await open()
    if ((act === 'draw' || act === 'retry_sheet') && pageId === id) {
      watch(id, true)
    }
  }

  app.addEventListener('input', (event) => {
    let target = event.target as Element
    if (
      !target.closest('[data-source]') && !target.matches('[data-story-text]')
    ) return
    carry()
    unsaved()
    tell('Saving…')
    saving = after(400, async () => {
      saving = null
      await save().catch(fail)
    })
  })
  app.addEventListener('change', async (event) => {
    let target = event.target as HTMLInputElement
    if (!target.matches('[data-gallery]')) return
    try {
      await request('consent', { id: book!.entity.eid, agree: target.checked })
      tell('Your gallery choice is saved.')
    } catch (e) {
      fail(e)
    }
  })
  app.addEventListener('submit', async (event) => {
    event.preventDefault()
    let form = event.target as HTMLFormElement
    if (form.matches('[data-chat]')) return
    unsaved()
    let submit = (event as SubmitEvent).submitter as HTMLButtonElement | null
    if (submit) submit.disabled = true
    try {
      if (form.matches('[data-source]')) {
        carry()
        let picker = photos?.picker
        await attach((await save()).entity.eid, picker)
        return
      }
      if (form.matches('[data-collection-form]')) {
        await request('assemble', {
          id: pageId,
          pages: [...new FormData(form).getAll('page')],
        })
      } else if (form.matches('[data-page]')) {
        await request('edit', {
          ...filled(form),
          id: book!.entity.eid,
          page: form.dataset.page,
        })
      } else if (form.matches('[data-checkout]')) {
        let receipt = await request('purchase', {
          id: book!.entity.eid,
          quote: filled(form).quote,
        })
        if (receipt.checkout) return location.assign(receipt.checkout)
      } else if (form.matches('[data-destination]')) {
        let { quantity, ...address } = filled(form)
        let id = book!.entity.eid
        let quote = await request('quote', {
          id,
          quantity: Number(quantity),
          address,
        })
        if (quote.pending) return follow(id, 'quoting')
      }
      await open()
    } catch (e) {
      fail(e)
    } finally {
      if (submit) submit.disabled = false
    }
  })
  app.addEventListener('click', async (event) => {
    let target = event.target as Element
    // Signing in comes back to the book that is open.
    let account = target.closest<HTMLAnchorElement>('[data-account]')
    if (account) {
      let login = new URL('https://yaks.app/login')
      login.searchParams.set('return', location.href)
      account.href = login.href
      return
    }
    let button = target.closest<HTMLButtonElement>('[data-act]')
    if (!button) return
    if (button.dataset.act === 'review') return awaitDecision(opening, 0)
    button.disabled = true
    // These leave the fields as they are, so a pending save still runs.
    let keeps = ['progress', 'cancel', 'discard', 'keep', 'delete']
    if (!keeps.includes(button.dataset.act!)) unsaved()
    try {
      await act(button)
    } catch (e) {
      fail(e)
    } finally {
      button.disabled = false
    }
  })
  show({})
  try {
    drafts = world.recovery(request, fail)
    let initial: Promise<void> | undefined
    routes.start(({ path, search }) => {
      view = path.replace(/^studio\/?/, '')
      if (replacing) return
      let idea = search.get('prompt')?.trim() ?? ''
      if (idea) address('new/' + crypto.randomUUID())
      return initial = open(idea).catch(fail)
    })
    await initial
  } catch (e) {
    fail(e)
  }
}
