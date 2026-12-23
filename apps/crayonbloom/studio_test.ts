import { clock, equal, ok, test, tick } from '@yaks/testing'
import { photoPicker } from '@yaks/print/photo-client'
import { parseHTML } from 'linkedom'
import { heldDrafts } from '@yaks/ux'
import { lightboxes } from '@yaks/ux/lightbox-browser'
import { h } from 'preact'
import { renderToString } from 'preact-render-to-string'
import { APPROVE } from './approve.ts'
import { placed } from './pages/chrome.ts'
import { run, type World } from './studio/run.ts'
import type { Book, Leaf } from './studio/rows.ts'
import { Page, type Studio } from './studio/views.ts'

let ONE = '00000000-0000-4000-8000-000000000001'
let book = (id: string, more: Partial<Book> = {}): Book => ({
  entity: { eid: id },
  doc: { title: 'Title of ' + id, body: 'Story of ' + id },
  coloring_book: {
    prompt: 'Idea of ' + id,
    mode: 'coloring',
    age: '8-12',
    style: 'ink',
    character: 'A fox in a red scarf',
    personalization: 'Mira',
    dedication: '',
  },
  ...more,
})
let leaf = (id: string, position: number, more: Partial<Leaf> = {}): Leaf => ({
  entity: { eid: id },
  coloring_page: { position, prompt: 'Scene ' + id, caption: 'Line ' + id },
  ...more,
})
let settings = {
  preview: false,
  photos: true,
  photoScope: 'owner',
  styles: ['pencil', 'ink'].map((id) => ({
    entity: { eid: id },
    doc: { title: id },
  })),
}

// A screen as the page draws it, under a preview's mount.
let drawn = (more: Partial<Studio>) =>
  parseHTML(renderToString(h(Page, {
    place: placed('https://fixture.test/preview/studio', '/studio'),
    screen: 'book',
    drawn: 1,
    signed: true,
    settings,
    shelf: [],
    book: null,
    pages: [],
    idea: '',
    gather: null,
    notice: { text: '' },
    ...more,
  }))).document
let texts = (within: ParentNode, selector: string) =>
  [...within.querySelectorAll(selector)].map((el) => el.textContent)

let shelf = drawn({
    screen: 'shelf',
    shelf: [
      book('a'),
      book('b', { book_print_review: {} }),
      book('c', { book_print_receipt: {} }),
    ],
  }),
  empty = drawn({ screen: 'shelf' }),
  saved = drawn({ book: book('a') }),
  fresh = drawn({ idea: 'A fox who bakes' }),
  pages = drawn({
    book: book('a'),
    pages: [
      leaf('p1', 1, { artwork: { blob: 'art', mime: 'image/png' } }),
      leaf('p2', 2, { page_failed: { message: 'The drawing timed out.' } }),
    ],
  }).querySelectorAll('.Sheet')

test('the shelf lists each book with how it stands, and an empty one says how to start', () => {
  equal(
    [...shelf.querySelectorAll('a[href*="/studio/book/"]')].map((card) => [
      card.getAttribute('href'),
      card.querySelector('h2')!.textContent,
      card.querySelector('.State')!.textContent,
    ]),
    [
      ['/preview/studio/book/a', 'Title of a', 'Saved on your shelf'],
      ['/preview/studio/book/b', 'Title of b', 'Print preview ready'],
      ['/preview/studio/book/c', 'Title of c', 'Print receipt saved'],
    ],
  )
  equal(texts(shelf, '.Card_Sub'), ['Idea of a', 'Idea of b', 'Idea of c'])
  equal(empty.querySelectorAll('a[href*="/studio/book/"]').length, 0)
  ok(empty.querySelector('.Empty')!.textContent!.includes('Start a new book'))
  equal(
    empty.querySelector('a[href$="/studio/new"]')!.textContent,
    'Start a new book',
  )
})

test('the editor draws a saved idea into the fields a save reads by name', () => {
  let source = saved.querySelector('[data-source]')!
  let value = (name: string) => {
    let field = source.querySelector(`[name=${name}]`)!
    return field.localName == 'select'
      ? field.querySelector('[selected]')!.getAttribute('value')
      : field.getAttribute('value') ?? field.textContent
  }
  equal(
    ['title', 'prompt', 'mode', 'age', 'style', 'character', 'personalization']
      .map(value),
    [
      'Title of a',
      'Idea of a',
      'coloring',
      '8-12',
      'ink',
      'A fox in a red scarf',
      'Mira',
    ],
  )
  ok(saved.querySelector('details[open] [name=character]'))
  equal(fresh.querySelector('details[open] [name=character]'), null)
  equal(fresh.querySelector('[name=prompt]')!.textContent, 'A fox who bakes')
  equal(fresh.querySelector('[data-act=prepare]'), null)
})

test('a page with artwork shows it and offers its free printable', () => {
  equal(
    pages[0].querySelector('img')!.getAttribute('src'),
    '/preview/studio/file?id=a&blob=art&width=640',
  )
  equal(
    pages[0].querySelector('a[data-lightbox]')!.getAttribute('href'),
    '/preview/studio/file?id=a&blob=art&width=2048',
  )
  equal(
    pages[0].querySelector('a[href*="/printable"]')!.getAttribute('href'),
    '/preview/studio/printable?id=a&page=p1',
  )
  equal(pages[1].querySelector('img'), null)
  equal(pages[1].querySelector('a'), null)
  equal(texts(pages[1], '.Sheet_Wait, .State'), [
    'Artwork has not been drawn yet.',
    'The drawing timed out.',
  ])
})

test('a parent compares the rates for their address and can change it without starting over', () => {
  let rates = [
    { id: 'regular', name: 'Standard', cents: 500 },
    { id: 'rush', name: 'Expedited', cents: 1500 },
  ]
  let quote = {
    quantity: 2,
    subtotal: 1400,
    currency: 'usd',
    expires: new Date(Date.now() + 3600000).toISOString(),
    destination: {
      name: 'Ada',
      address: {
        line1: '1 Elm St',
        city: 'Sturgis',
        state: 'MI',
        postal_code: '49091',
        country: 'US',
      },
    },
    levels: rates.map((shipping) => ({
      id: shipping.id,
      shipping,
      subtotal: 1400,
      copies: { first: 1000, extra: 400 },
      tax: 100,
      total: 1500 + shipping.cents,
      arrival: { earliest: '2026-12-15', latest: '2026-12-19' },
    })),
  }
  let show = (used = '') =>
    drawn({
      book: book('a', {
        book_print_review: {
          document: {
            pages: [],
            interior: { blob: 'inside' },
            cover: { blob: 'cover' },
          },
        },
        approval: { decision: 'yes', choice: APPROVE },
        book_print_quote: { quote },
        book_print_receipt: used
          ? { receipt: { quote: used, status: 'paid' } }
          : undefined,
      }),
    })
  let card = show()
  let choices = card.querySelectorAll('[data-checkout] input')
  equal([...choices].map((input) => input.getAttribute('value')), [
    'regular',
    'rush',
  ])
  ok(choices[0].closest('label')!.textContent!.includes('20.00'))
  ok(choices[1].closest('label')!.textContent!.includes('30.00'))
  let standard = choices[0].closest('label')!.textContent!
  ok(standard.includes('$10.00 first copy · $4.00 per extra copy'))
  ok(standard.includes('$2.50 shipping per copy on average'))
  ok(standard.includes('$6.50 per extra copy with its share of shipping'))
  ok(card.querySelector('[data-checkout]')!.textContent!.includes('Dec 15'))
  equal(
    card.querySelector('[name=street1]')!.getAttribute('value'),
    '1 Elm St',
  )
  equal(card.querySelector('[name=quantity]')!.getAttribute('value'), '2')
  equal(show('rush').querySelector('[data-checkout]'), null)
})

test('an older quote with a total alone still opens its own checkout', () => {
  let quote = {
    id: crypto.randomUUID(),
    currency: 'USD',
    total: 1220,
    shipping: { name: 'Ground' },
    expires: new Date(Date.now() + 3600000).toISOString(),
  }
  let card = drawn({
    book: book('a', {
      book_print_review: {
        document: {
          pages: [],
          interior: { blob: 'inside' },
          cover: { blob: 'cover' },
        },
      },
      approval: { decision: 'yes', choice: APPROVE },
      book_print_quote: { quote },
    }),
  })
  let choice = card.querySelector('[data-checkout] input')!
  equal(choice.getAttribute('value'), quote.id)
  ok(choice.closest('label')!.textContent!.includes('12.20'))
  ok(!choice.closest('label')!.textContent!.includes('NaN'))
})

let held = <T>() => {
  let resolve!: (value: T) => void
  let promise = new Promise<T>((done) => resolve = done)
  return { promise, resolve }
}
// What a browser's fields have and linkedom's lack: the value a field was
// written with, which is how a view fills one.
let defaults = (window: unknown) => {
  let made = window as Record<string, { prototype: object }>
  let reflect = (
    tag: string,
    name: string,
    get: (el: Element) => unknown,
    set: (el: Element, value: string) => void,
  ) =>
    Object.defineProperty(made[tag].prototype, name, {
      configurable: true,
      get() {
        return get(this)
      },
      set(value) {
        set(this, value)
      },
    })
  reflect(
    'HTMLInputElement',
    'defaultValue',
    (el) => el.getAttribute('value') ?? '',
    (el, value) => el.setAttribute('value', value),
  )
  reflect(
    'HTMLTextAreaElement',
    'defaultValue',
    (el) => el.textContent,
    (el, value) => el.textContent = value,
  )
  return () => {
    for (let tag of ['HTMLInputElement', 'HTMLTextAreaElement']) {
      Reflect.deleteProperty(made[tag].prototype, 'defaultValue')
    }
  }
}

// The studio running on a document, the worker's doors answered here.
// Preact draws on the document the runtime names, so a fixture names its own
// for as long as it is acted on (`amid`) and puts back what was there.
let studio = async (
  address = `https://fixture.test/studio/new/${ONE}`,
  refused: Record<string, string> = {},
  signed = false,
  picker?: World['photoPicker'],
) => {
  let { document, window } = parseHTML(
    `<div id="app"${signed ? ' data-signed' : ''}><p>Opening…</p></div>`,
  )
  Object.defineProperty(document, 'baseURI', { value: address })
  let amid = async <T>(act: () => T | Promise<T>): Promise<T> => {
    let before = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Object.defineProperty(globalThis, 'document', {
      value: document,
      configurable: true,
    })
    let undefault = defaults(window)
    try {
      return await act()
    } finally {
      undefault()
      if (before) Object.defineProperty(globalThis, 'document', before)
      else Reflect.deleteProperty(globalThis, 'document')
    }
  }
  let app = document.querySelector('#app')!,
    // deno-lint-ignore no-explicit-any
    handlers = new Map<string, (event: any) => Promise<void>>()
  app.addEventListener = (name: string, heard: unknown) =>
    void handlers.set(name, heard as () => Promise<void>)
  let at = new URL(address)
  let location = {
    get hash() {
      return at.hash
    },
    set hash(hash: string) {
      at.hash = hash
    },
    get href() {
      return at.href
    },
  }
  let loads = new Map<string, ReturnType<typeof held<Book>>>()
  let pages: Leaf[] = []
  let posts: { name: string; value: Record<string, unknown> }[] = []
  let save: ReturnType<typeof held<Book>> | undefined
  let fetch = async (url: URL, init?: RequestInit) => {
    let name = url.pathname.split('/').pop()!, value: unknown = {}
    if (refused[name]) {
      return { ok: false, json: () => ({ error: refused[name] }) }
    }
    if (init?.body) {
      let body = JSON.parse(String(init.body))
      posts.push({ name, value: body })
      if (name == 'chat') value = await loads.get(body.id)!.promise
      if (name == 'progress') {
        value = (await loads.get(body.id)!.promise).book_print_receipt?.receipt
      }
      if (name == 'save' || name == 'photos') {
        value = await (save?.promise ?? book(body.id ?? body.draft))
      }
    } else if (name == 'settings') value = settings
    else if (name == 'shelf') value = []
    else if (name == 'book' || name == 'review') {
      let loaded = await loads.get(url.searchParams.get('id')!)!.promise
      value = name == 'review'
        ? {
          revision: loaded.book_print_review?.revision,
          approval: loaded.approval,
        }
        : { book: loaded, pages }
    }
    return { ok: true, json: () => value }
  }
  let navigate!: Parameters<World['routes']['start']>[0], place = ''
  let hear = () =>
    navigate({
      path: at.pathname.slice(1),
      search: at.searchParams,
      hash: at.hash,
    })
  let go = (path: string) => {
    at = new URL('/' + path, at)
    return hear()
  }
  let time = clock()
  let replace = (id: string, more: Partial<Book> = {}) =>
    loads.set(id, { promise: Promise.resolve(book(id, more)), resolve() {} })
  let world = {
    after: time.after,
    photoPicker: picker ??
      (() => ({
        add() {},
        value: () => Promise.resolve(),
        reset: () => Promise.resolve(),
        close() {},
      })),
    document,
    location,
    routes: {
      href: (path: string) => '/' + path,
      go: (path: string) => {
        void go(path)
        return true
      },
      start: (draw: typeof navigate) => {
        navigate = draw
        void hear()
        return () => {}
      },
    },
    fetch,
    FormData: function (form: Element) {
      return [...form.querySelectorAll('[name]')].map((field) => [
        field.getAttribute('name'),
        (field as HTMLInputElement).value,
      ])
    },
    recovery: () =>
      Promise.resolve({
        drafts: heldDrafts(),
        bind(form: Element, name: string) {
          if (form.matches('[data-source]')) place = name
        },
        field() {},
        unbind() {},
        close() {},
      }),
  }
  await amid(() => run(world as unknown as World))
  return {
    amid,
    time,
    replace,
    returnToTab: () =>
      document.dispatchEvent(new window.Event('visibilitychange')),
    posts,
    fire: async (selector: string, type: string, props = {}) => {
      let event = new window.Event(type, { bubbles: true, cancelable: true })
      app.querySelector(selector)!.dispatchEvent(Object.assign(event, props))
      await tick()
    },
    location,
    $: <T extends Element = HTMLInputElement>(selector: string) =>
      app.querySelector<T>(selector)!,
    place: () => place,
    // Go to a book; its read answers when `resolve` is called.
    load: (id: string) => {
      let response = held<Book>()
      loads.set(id, response)
      let done = go('studio/book/' + id)
      return { done, resolve: () => response.resolve(book(id)) }
    },
    // Go to a book and wait until it is drawn.
    opened: (id: string, more: Partial<Book> = {}, leaves: Leaf[] = []) => {
      pages = leaves
      replace(id, more)
      return go('studio/book/' + id)
    },
    holdSave: () => save = held<Book>(),
    submit: () =>
      handlers.get('submit')!({
        preventDefault() {},
        target: app.querySelector('[data-source]'),
      }),
    input: (target: Element) => handlers.get('input')!({ target }),
    press: (selector: string) =>
      handlers.get('click')!({ target: app.querySelector(selector) }),
  }
}
let prompted = await studio(
    'https://fixture.test/studio?prompt=A+fox+who+bakes',
  ),
  refused = await studio('https://fixture.test/studio', {
    shelf: 'Sign in to open your shelf.',
  }),
  signing = await studio(),
  member = await studio(undefined, {}, true),
  racing = await studio(),
  leaving = await studio(),
  typing = await studio(undefined, { collection: 'No pages to gather.' }),
  zooming = await studio(),
  preparing = await studio()

test('an idea brought in the address opens a new book and is saved at once', () => {
  let [{ name, value }] = prompted.posts
  equal([name, value.prompt], ['save', 'A fox who bakes'])
  equal(
    prompted.location.href,
    'https://fixture.test/studio/book/' + value.draft,
  )
  equal(prompted.$('[name=prompt]').value, 'A fox who bakes')
  let said = prompted.$('[role=status]')
  equal([said.textContent, said.className], ['Saved.', 'Notice'])
})

test('a refusal is said where the person is looking, as a failure', () => {
  let said = refused.$('main [role=status]')
  equal(said.textContent, 'Sign in to open your shelf.')
  ok(said.classList.contains('Notice-negative'))
})

test('signing in returns to the book that is open, its drafts kept under its own place', () =>
  signing.amid(async () => {
    let f = signing,
      login = async () => {
        await f.press('[data-account]')
        return new URL(f.$('[data-account]').getAttribute('href')!)
      }
    let fresh = await login()
    equal(fresh.origin + fresh.pathname, 'https://yaks.app/login')
    equal(
      fresh.searchParams.get('return'),
      `https://fixture.test/studio/new/${ONE}`,
    )
    equal(f.place(), 'book:' + ONE)
    await f.opened('b')
    equal(
      (await login()).searchParams.get('return'),
      'https://fixture.test/studio/book/b',
    )
    equal(f.place(), 'book:b')
  }))

test('a person signed in is not asked to sign in', () => {
  ok(signing.$('[data-account]'))
  equal(member.$('[data-account]'), null)
})

test('the latest book stays when an older read finishes later', () =>
  racing.amid(async () => {
    let a = racing.load('a'), b = racing.load('b')
    b.resolve()
    await b.done
    a.resolve()
    await a.done
    equal(racing.$('[name=title]').value, 'Title of b')
  }))

test('the visible book is the one saved while the next book loads', () =>
  leaving.amid(async () => {
    let f = leaving
    await f.opened('a')
    let b = f.load('b')
    await f.submit()
    b.resolve()
    await b.done
    equal(f.posts.find((post) => post.name == 'save')!.value.id, 'a')
  }))

test('the saved book is the one prepared when navigation finishes during its save', () =>
  preparing.amid(async () => {
    let f = preparing
    await f.opened('a')
    let saved = f.holdSave(), pressed = f.press('[data-act=prepare]')
    await f.opened('b')
    saved.resolve(book('a'))
    await pressed
    equal(f.posts.find((post) => post.name == 'prepare')!.value.id, 'a')
  }))

test('what is typed stays when the page says something back, and a draw puts back what is saved', () =>
  typing.amid(async () => {
    let f = typing
    await f.opened('a')
    f.$('[name=title]').value = 'Typed and not saved'
    await f.press('[data-act=choose]')
    equal(f.$('[role=status]').textContent, 'No pages to gather.')
    equal(f.$('[name=title]').value, 'Typed and not saved')
    await f.opened('a')
    equal(f.$('[name=title]').value, 'Title of a')
  }))

test('zoom steps through the print review separately from saved drawings and leaves edits in place', () =>
  zooming.amid(async () => {
    let f = zooming
    await f.opened('a', {
      book_print_review: {
        document: {
          pages: [
            { blob: 'front', role: 'cover', number: 1 },
            { blob: 'inside', role: 'interior', number: 1 },
          ],
          cover: { blob: 'cover-pdf' },
          interior: { blob: 'interior-pdf' },
        },
      },
    }, [
      leaf('p1', 1, { artwork: { blob: 'art', mime: 'image/png' } }),
      leaf('p2', 2, { artwork: { blob: 'maze', mime: 'application/pdf' } }),
    ])
    let document = f.$('main').ownerDocument
    let source = '/studio/file?id=a&blob='
    equal(
      document.querySelector('object')?.getAttribute('data'),
      source + 'maze',
    )
    ok(document.querySelector(`a[href="${source}cover-pdf"]`))
    let [drawings, review] = document.querySelectorAll('[data-lightbox-group]')
    equal(drawings.querySelectorAll('[data-lightbox]').length, 1)
    let cover = review.querySelector('img')!
    ok(cover.getAttribute('srcset')?.includes(source + 'front&width=480 480w'))
    let title = document.querySelector<HTMLInputElement>('[name=title]')!
    title.value = 'An unsaved title'
    await f.input(title)
    let dialog = document.querySelector<HTMLDialogElement>('#lightbox')!
    let win = document.defaultView!
    let history = Object.getOwnPropertyDescriptor(win, 'history')
    Object.defineProperty(win, 'history', {
      configurable: true,
      value: { pushState() {} },
    })
    Object.assign(dialog, { showModal: () => dialog.setAttribute('open', '') })
    lightboxes(document)
    try {
      cover.dispatchEvent(Object.assign(
        new win.Event('click', { bubbles: true, cancelable: true }),
        { button: 0 },
      ))
    } finally {
      if (history) Object.defineProperty(win, 'history', history)
      else Reflect.deleteProperty(win, 'history')
    }
    await f.press('[data-lightbox-group] a[href*="blob=front"] img')
    let image = dialog.querySelector('img')!
    equal(image.getAttribute('src'), source + 'front&width=2048')
    dialog.querySelector<HTMLElement>('[data-lightbox-step="1"]')!.click()
    equal(image.getAttribute('src'), source + 'inside&width=2048')
    equal(title.value, 'An unsaved title')
    await f.opened('b')
    equal(
      f.posts.find((post) => post.name === 'save')?.value.title,
      'An unsaved title',
    )
  }))

let preview = {
  book_print_review: {
    revision: 'first',
    document: {
      pages: [],
      interior: { blob: 'inside' },
      cover: { blob: 'outside' },
    },
  },
}
let waiting = await studio(undefined, {}, true)
test("the preview receives its approval buttons without replacing a parent's edits", () =>
  waiting.amid(async () => {
    let f = waiting
    await f.opened('a', preview)
    f.$('[name=title]').value = 'Keep this edit'
    equal(f.$('[data-act=approve]'), null)
    await f.time.advance(1000)
    f.replace('a', { ...preview, approval: { decision: 'first-choice' } })
    await f.time.advance(2000)
    equal(f.$('[name=title]').value, 'Keep this edit')
    await f.press('[data-act=approve]')
    equal(
      f.posts.find((post) => post.name == 'approve')!.value.decision,
      'first-choice',
    )
  }))

test('a guest can sign in to approve a prepared book', () => {
  let guest = drawn({ signed: false, book: book('a', preview) })
  ok(guest.querySelector('main [data-account]'))
  equal(guest.querySelector('[data-act=approve]'), null)
})

let returning = await studio(undefined, {}, true)
test('an answer in Updates reaches the studio when the parent returns', () =>
  returning.amid(async () => {
    let f = returning
    let approval = { decision: 'first-choice' }
    await f.opened('a', { ...preview, approval })
    ok(f.$('[data-act=approve]'))
    f.replace('a', {
      ...preview,
      approval: { ...approval, choice: 'Change pages' },
    })
    f.returnToTab()
    await f.time.advance(1)
    equal(f.$('[data-act=approve]'), null)
    ok(f.$('main').textContent?.includes('prepare the book again'))
  }))
let preparingBook = {
  book_print_preparation: { document: 'print', source: 'edition' },
}
let reviewedBook = {
  book_print_review: {
    document: {
      pages: [{ blob: 'page', role: 'interior', number: 1 }],
      interior: { blob: 'inside' },
      cover: { blob: 'outside' },
    },
  },
  approval: { decision: 'ask' },
}

test('reopening a book follows its saved print job to review without submitting it again', async () => {
  let f = await studio(undefined, {}, true)
  await f.amid(async () => {
    await f.opened('a', preparingBook)
    equal(f.$('[data-act=prepare]'), null)
    ok(f.$('[role=status]').textContent!.includes('review'))
    f.replace('a', reviewedBook)
    await f.time.advance(3000)
    equal(f.posts, [{ name: 'preparation', value: { id: 'a' } }])
    ok(f.$('[data-act=approve]'))
    equal(f.$('[role=status]').textContent, '')
  })
})

test('reopening a book follows an existing price request without resubmitting the address', async () => {
  let f = await studio(undefined, {}, true)
  let approved = {
    ...reviewedBook,
    approval: { decision: 'ask', choice: APPROVE },
  }
  let price = {
    id: crypto.randomUUID(),
    currency: 'USD',
    total: 1220,
    shipping: { name: 'Ground Select' },
    expires: new Date(Date.now() + 60 * 60_000).toISOString(),
  }
  await f.amid(async () => {
    await f.opened('a', {
      ...approved,
      book_print_quote: { quote: { ...price, pending: true } },
    })
    equal(f.$('main').textContent!.includes('Ground Select'), false)
    f.replace('a', { ...approved, book_print_quote: { quote: price } })
    await f.time.advance(3000)
    equal(f.posts, [{ name: 'quoting', value: { id: 'a' } }])
    ok(f.$('main').textContent!.includes('Ground Select'))
  })
})

test('leaving a waiting book stops checking it, and a failed preparation offers a retry', async () => {
  let f = await studio(undefined, {
    preparation: 'Resume the saved document.',
  })
  await f.amid(async () => {
    await f.opened('a', preparingBook)
    await f.opened('b')
    await f.time.advance(3000)
    equal(f.$('[role=status]').textContent, '')
    await f.opened('a', preparingBook)
    await f.time.advance(3000)
    equal(f.$('[role=status]').textContent, 'Resume the saved document.')
    ok(f.$('[data-act=prepare]'))
  })
})

test('the receipt survives an edited draft, with tracking but no further charge or cancellation after shipping', () => {
  let tracking = 'https://shipping.test/parcel'
  let receipt = {
    status: 'shipped',
    checkout: 'https://pay.test/',
    title: 'Across the river',
    quantity: 2,
    shipping: 'Standard',
    payment: { total: 1234, currency: 'usd' },
    tracking: [tracking, 'javascript:void(0)'],
  }
  let card = drawn({
    book: book('edited', { book_print_receipt: { receipt } }),
  }).querySelector('[aria-label="Your print order"]')!
  ok(card.textContent!.includes(receipt.title))
  ok(card.textContent!.includes('$12.34'))
  equal(texts(card, '[role=status]'), ['Shipped'])
  equal([...card.querySelectorAll('a')].map((a) => a.getAttribute('href')), [
    tracking,
  ])
  equal(card.querySelector('[data-act=cancel]'), null)
})

test('the receipt says when the book is expected to ship and arrive', () => {
  let receipt = {
    status: 'in_production',
    dispatch: { earliest: '2026-12-25', latest: '2026-12-25' },
    arrival: { earliest: '2026-12-28', latest: '2026-12-30' },
  }
  let said = drawn({
    book: book('dated', { book_print_receipt: { receipt } }),
  }).querySelector('[aria-label="Your print order"]')!.textContent!
  ok(said.includes('Expected to ship: Fri, Dec 25'))
  ok(said.includes('Estimated delivery: Mon, Dec 28 to Wed, Dec 30'))
})

test('an older receipt with a single tracking address stays read-only', () => {
  let tracking = 'https://shipping.test/older'
  let receipt = { historical: true, status: 'in_production', tracking }
  let card = drawn({
    book: book('older', { book_print_receipt: { receipt } }),
  }).querySelector('[aria-label="Your print order"]')!
  equal(texts(card, '[role=status]'), ['Printing'])
  equal(card.querySelector('a')?.getAttribute('href'), tracking)
  equal(card.querySelector('button'), null)
})

let following = await studio()
test('checking the order during an edit keeps the draft and saves it', () =>
  following.amid(async () => {
    let f = following
    let id = crypto.randomUUID()
    let order = (status: string) => ({
      book_print_receipt: { receipt: { id, status } },
    })
    await f.opened('a', order('payment_pending'))
    let title = f.$('[name=title]')
    title.value = 'The next chapter'
    await f.input(title)
    f.replace('a', order('in_production'))
    await f.press('[data-act=progress]')
    equal(
      f.$('[aria-label="Your print order"] [role=status]').textContent,
      'Printing',
    )
    equal(f.$('[name=title]').value, 'The next chapter')
    await f.time.advance(500)
    equal(f.posts.at(-1)?.value.title, 'The next chapter')
    equal(f.$('[role=status]').textContent, 'Saved.')
  }))

let deleting = await studio(),
  stuck = await studio(undefined, { delete: 'This book has an open order.' })
let confirm = '[aria-label="Delete this book"]'
test('deleting a book asks first, saves what was typed, then shows the shelf', () =>
  deleting.amid(async () => {
    let f = deleting
    await f.opened('a')
    await f.press('[data-act=discard]')
    await f.press('[data-act=keep]')
    equal(f.$(confirm), null)
    let title = f.$('[name=title]')
    title.value = 'Typed just before'
    await f.input(title)
    await f.press('[data-act=discard]')
    equal(f.posts, [])
    await f.press('[data-act=delete]')
    await tick()
    equal(f.posts.map((p) => p.name), ['save', 'delete'])
    equal(f.posts[1].value, { id: 'a' })
    equal(new URL(f.location.href).pathname, '/studio')
    equal(f.$('[role=status]').textContent, 'Deleted “Title of a”.')
    await f.time.advance(500)
    equal(f.posts.length, 2)
  }))

test('a book that cannot be deleted stays open and says why', () =>
  stuck.amid(async () => {
    let f = stuck
    await f.opened('a')
    await f.press('[data-act=discard]')
    await f.press('[data-act=delete]')
    equal(
      f.$(confirm + ' [role=alert]').textContent,
      'This book has an open order.',
    )
    equal(f.$('[name=title]').value, 'Title of a')
  }))

test('saving photos waits for the upload, attaches to the saved book and only then clears the picker', async () => {
  let sent = {
    draft: crypto.randomUUID(),
    photos: ['a'.repeat(64)],
    consent: true as const,
  }
  let resets = 0
  let refused: Record<string, string> = { photos: 'Try again.' }
  let f = await studio(undefined, refused, false, () => ({
    add() {},
    value: () => Promise.resolve(sent),
    reset: () => {
      resets++
      return Promise.resolve()
    },
    close() {},
  }))
  await f.amid(async () => {
    await f.press('[data-act=photos]')
    equal(resets, 0)
    equal(f.$('[role=status]').textContent, 'Try again.')
    delete refused.photos
    await f.press('[data-act=photos]')
    equal(f.posts.at(-1), {
      name: 'photos',
      value: { id: ONE, references: sent },
    })
    equal(resets, 1)
  })
})

test('polling for art preserves the photo picker and opening another book clears it', async () => {
  let f = await studio(
    undefined,
    {},
    false,
    (container, base, key, scope) =>
      photoPicker(container, base, key, scope, {
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        indexedDB: {} as IDBFactory,
        fetch: () => {
          throw Error('An upload needs consent')
        },
      }),
  )
  await f.amid(async () => {
    await f.opened(ONE, { page_drawing: true })
    let picker = () => f.$('[data-photos] input[type=file]')
    let first = picker()
    ok(first)
    await f.time.advance(1500)
    ok(picker() === first)
    await f.opened('b')
    ok(picker() !== first)
  })
})

test('a photo starts the chat, a reply brings the character sheet and a later visit keeps the conversation and draft', async () => {
  let sent = {
    draft: crypto.randomUUID(),
    photos: ['a'.repeat(64)],
    consent: true as const,
  }
  let held: File[] = []
  let refused: Record<string, string> = { chat: 'Try again.' }
  let f = await studio(undefined, refused, false, () => ({
    add(files) {
      held.push(...files)
    },
    value: () => Promise.resolve(held.length ? sent : undefined),
    reset: () => {
      held = []
      return Promise.resolve()
    },
    close() {},
  }))
  let line = {
    id: 'first',
    role: 'user' as const,
    body: 'Here are my photos.',
    photos: ['/studio/photo?id=private'],
  }
  let reply = {
    id: 'next',
    role: 'assistant' as const,
    body: 'Which **markings** should we change?',
    photos: [],
  }
  let answered = {
    chat: { lines: [line, reply], pending: false },
    sheet: 'drawing',
    photos: { count: 1 },
  }
  await f.amid(async () => {
    let message = () => f.$('[name=message]')
    let write = async (text: string) => {
      message().value = text
      await f.fire('[name=message]', 'input')
    }
    let send = () => f.fire('[data-chat]', 'submit')
    ok(f.$('[role=log]').textContent!.includes('Add photos'))
    let photo = new File(['cat'], 'cat.png', { type: 'image/png' })
    await f.fire('[name=message]', 'paste', {
      clipboardData: { files: [photo] },
    })
    equal(held.length, 1)
    await send()
    equal(held.length, 1)
    ok(f.$('.Desk_Talk').textContent!.includes('Try again.'))
    delete refused.chat
    f.replace(ONE, { chat: { lines: [line], pending: true } })
    await send()
    equal(held.length, 0)
    equal(f.posts.at(-1), {
      name: 'chat',
      value: { id: ONE, message: '', references: sent },
    })
    equal(f.$('[role=log] img').getAttribute('src'), line.photos[0])
    let field = message()
    await write('Keep the white socks.')
    f.replace(ONE, answered)
    await f.time.advance(1600)
    ok(
      f.$('[role=log]').textContent!.includes(
        'Which markings should we change?',
      ),
    )
    equal(f.$('[role=log] strong').textContent, 'markings')
    equal(
      f.$('.Desk_Sheet img').getAttribute('src'),
      '/studio/file?id=' + ONE + '&blob=drawing&width=640',
    )
    ok(message() === field)
    await f.opened('other')
    equal(message().value, '')
    await f.opened(ONE, answered)
    equal(message().value, 'Keep the white socks.')
    await send()
    equal(f.posts.at(-1), {
      name: 'chat',
      value: { id: ONE, message: 'Keep the white socks.' },
    })
    equal(message().value, '')
  })
})
