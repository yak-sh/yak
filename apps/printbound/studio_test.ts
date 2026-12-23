// The studio as a person meets it: studio.html in a LinkeDOM document with
// the desk started in it, and the studio's door answered here. Each case has
// a desk of its own, opened as the file loads; it types and presses, then
// reads what shows and what was sent.
import { cleanup, clock, equal, match, test, tick } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { type Page, start } from './desk.ts'

// The Worker sets the bar, and its sign-in link, where the page marks it.
let html = (await Deno.readTextFile(new URL('./studio.html', import.meta.url)))
  .replace(
    '<!--mast-->',
    '<a data-account href="https://fixture.test/_yaks/signin">Sign in to order</a>',
  )
let NEW = '00000000-0000-4000-8000-000000000001'
let AT = 'https://fixture.test/studio'

type Json = Record<string, unknown>
let held = <T>() => {
  let resolve!: (value: T) => void
  let promise = new Promise<T>((done) => resolve = done)
  return { promise, resolve }
}
let row = (id: string, more: Json = {}): Json => ({
  entity: { eid: id },
  doc: { title: id },
  book_source: { markdown: 'Words from ' + id },
  ...more,
})
// The parts of the book left to the usual, as the form sends them.
let usual = { binding: '', trim: '', color: '', paper: '', finish: '' }
let prepared = {
  book_prepared: {
    document: {
      pages: [{ role: 'title', number: 1, blob: 'p1' }],
      interior: { blob: 'in' },
      cover: { blob: 'co' },
    },
  },
}

// preact makes its elements from the `document` global, so whoever draws is
// lent the page's for as long as it does.
let lend = (document: unknown) => {
  let g = globalThis as { document?: unknown }, was = g.document
  g.document = document
  return () => void (g.document = was)
}

// What the door answers, by the name asked: a function of what was posted,
// or of the id a read named. An answer with an `error` is a refusal.
type Answers = Record<string, (asked: Json) => unknown>
let door: Answers = {
  shelf: () => [],
  book: ({ id }) => row(String(id)),
  save: ({ id, draft }) => row(String(id ?? draft)),
}

let desk = async (view = '/new/' + NEW, answers: Answers = {}) => {
  // The page's events are LinkeDOM's own; the window's are the runtime's.
  let { document, Event: Dom } = parseHTML(html)
  Object.defineProperty(document, 'baseURI', { value: AT })
  let root = document.querySelector('#desk')!
  let time = clock()
  let posts: { name: string; value: Json }[] = [], went: string[] = []
  let bound: string[] = []
  let location = {
    get pathname() {
      return '/studio' + view
    },
    get href() {
      return AT + view
    },
    assign: (url: string) => void went.push(url),
  }
  let hear: Parameters<Page['routes']['start']>[0]
  let show = () =>
    hear({ path: 'studio' + view, search: new URLSearchParams(), hash: '' })
  let fetch: Page['fetch'] = async (url, init) => {
    let name = url.pathname.split('/').pop()!
    let value = init?.body ? JSON.parse(String(init.body)) : undefined
    if (value) posts.push({ name, value })
    let answer = await (answers[name] ?? door[name] ?? (() => ({})))(
      value ?? { id: url.searchParams.get('id') },
    ) as Json
    return { ok: !answer?.error, json: () => Promise.resolve(answer) }
  }
  let back = lend(document)
  await start(root, {
    fetch,
    location: location as unknown as Location,
    routes: {
      start: (draw) => {
        hear = draw
        void show()
        return () => {}
      },
      go: (to) => {
        view = to?.slice('studio'.length) ?? ''
        void show()
        return true
      },
    },
    recovery: () =>
      Promise.resolve({
        bind: (_form, place) => void bound.push(place),
        unbind: () => void bound.splice(0),
      }),
    // FormData's reading of a form of text fields and radios.
    read: (form) =>
      Object.fromEntries(
        Array.from(
          form.querySelectorAll<HTMLInputElement>('[name]'),
        ).filter((f) => f.type != 'radio' || f.checked).map((f) => [
          f.getAttribute('name'),
          f.value,
        ]),
      ),
    after: time.after,
  })
  back()
  let field = (name: string) =>
    root.querySelector<HTMLInputElement>(`[name=${name}]`)!
  let pressable = (words: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button, a'))
      .find((b) => b.textContent == words)!
  return {
    document,
    root,
    time,
    posts,
    went,
    bound,
    location,
    field,
    pressable,
    sent: (name: string) =>
      posts.filter((p) => p.name == name).map((p) => p.value),
    said: () => root.querySelector('[role=status]')!.textContent,
    pick: (name: string, value: string) => {
      for (
        let radio of root.querySelectorAll<HTMLInputElement>(`[name=${name}]`)
      ) radio.checked = radio.value == value
    },
    choose: (name: string, value: string) => {
      for (let option of field(name).querySelectorAll('option')) {
        option.toggleAttribute('selected', option.value == value)
      }
      field(name).dispatchEvent(new Dom('change', { bubbles: true }))
      return tick()
    },
    type: (name: string, text: string) => {
      field(name).value = text
      field(name).dispatchEvent(new Dom('input', { bubbles: true }))
    },
    // A press, and the form it sends where the button is its form's send.
    press: (words: string) => {
      let button = pressable(words)
      button.dispatchEvent(new Dom('click', { bubbles: true }))
      if (button.getAttribute('type') == 'submit') {
        button.closest('form')!.dispatchEvent(
          new Dom('submit', { bubbles: true, cancelable: true }),
        )
      }
      return tick()
    },
    go: (to: string) => {
      view = to
      void show()
      return tick()
    },
    account: () => {
      let link = document.querySelector('[data-account]')!
      link.dispatchEvent(new Dom('click', { bubbles: true }))
      return new URL(link.getAttribute('href')!)
    },
  }
}
type Desk = Awaited<ReturnType<typeof desk>>

// A case about the studio, at a desk already open.
let studio = (does: string, d: Desk, act: (d: Desk) => Promise<void>) =>
  test('the studio ' + does, () => {
    cleanup(lend(d.document))
    return act(d)
  })

studio(
  'signs in from the open book and comes back to it',
  await desk(),
  async (d) => {
    let fresh = d.account()
    equal(fresh.origin + fresh.pathname, 'https://fixture.test/_yaks/signin')
    equal(fresh.searchParams.get('return'), `${AT}/new/${NEW}`)
    equal(d.bound, ['book:' + NEW])
    await d.go('/book/b')
    equal(d.account().searchParams.get('return'), AT + '/book/b')
    equal(d.bound, ['book:b'])
  },
)

let a = held<Json>(), b = held<Json>()
studio(
  'keeps the latest book when older reads finish later',
  await desk(undefined, { book: ({ id }) => (id == 'a' ? a : b).promise }),
  async (d) => {
    d.go('/book/a')
    d.go('/book/b')
    b.resolve(row('b'))
    await tick()
    a.resolve(row('a'))
    await tick()
    equal(d.field('title').value, 'b')
  },
)

let next = held<Json>()
studio(
  'saves the visible book while the next book loads',
  await desk('/book/a', {
    book: ({ id }) => id == 'a' ? row('a') : next.promise,
  }),
  async (d) => {
    d.go('/book/b')
    await d.press('Save draft')
    next.resolve(row('b'))
    await tick()
    equal(d.sent('save')[0].id, 'a')
    equal(d.field('title').value, 'b')
  },
)

let saved = held<Json>()
studio(
  'prepares the saved book if another opens during its save',
  await desk('/book/a', { save: () => saved.promise }),
  async (d) => {
    d.press('Preview my book')
    await d.go('/book/b')
    saved.resolve(row('a'))
    await tick()
    equal(d.sent('prepare'), [{ id: 'a' }])
  },
)

studio(
  'saves typed words a pause after the last, as a draft and then as the book',
  await desk(),
  async (d) => {
    d.type('title', 'Moon')
    equal(d.said(), 'Saving…')
    await d.time.advance(399)
    d.type('markdown', '# One')
    await d.time.advance(399)
    equal(d.posts, [])
    await d.time.advance(1)
    await tick()
    let words = {
      title: 'Moon',
      author: '',
      markdown: '# One',
      dedication: '',
      ...usual,
    }
    equal(d.sent('save'), [{ ...words, draft: NEW }])
    equal([d.said(), d.location.pathname], ['Saved.', '/studio/book/' + NEW])
    await d.press('Save draft')
    equal(d.sent('save')[1], { ...words, id: NEW })
  },
)

studio(
  'saves a chosen part at once and shows what the book now prints as',
  await desk('/book/a', {
    book: ({ id }) =>
      row(String(id), {
        book_priced: {
          format: '6×9 standard hardcover, black and white',
          price: 4900,
          extra: 2500,
          from: true,
        },
      }),
  }),
  async (d) => {
    await d.choose('binding', 'casewrap')
    equal(d.sent('save').map((s) => s.binding), ['casewrap'])
    equal(d.posts.length, 1)
    match(
      d.root.textContent!,
      /6×9 standard hardcover, black and white: from \$49, and \$25 each extra copy/,
    )
  },
)

let first = held<Json>(), saves = [first.promise, row(NEW)]
studio(
  'sends one save at a time',
  await desk(undefined, { save: () => saves.shift() }),
  async (d) => {
    d.type('title', 'One')
    await d.time.advance(400)
    d.type('title', 'Two')
    await d.time.advance(400)
    equal(d.sent('save').map((s) => s.title), ['One'])
    first.resolve(row(NEW))
    await tick()
    equal(d.sent('save').map((s) => s.title), ['One', 'Two'])
  },
)

studio(
  'sends a save owed to the book being left',
  await desk('/book/a'),
  async (d) => {
    d.type('title', 'Kept')
    await d.go('/book/b')
    equal(d.sent('save'), [{
      title: 'Kept',
      author: '',
      markdown: 'Words from a',
      dedication: '',
      ...usual,
      id: 'a',
    }])
  },
)

studio(
  'shelves saved books and starts a new one',
  await desk('', {
    shelf: () => [row('a'), row('b', prepared), row('c', { book_receipt: {} })],
  }),
  async (d) => {
    equal(
      Array.from(
        d.root.querySelectorAll('a[href^="studio/book/"]'),
        (a) => [a.getAttribute('href'), a.textContent],
      ),
      [
        ['studio/book/a', 'aDraft'],
        ['studio/book/b', 'bPages ready to check'],
        ['studio/book/c', 'cOrdered'],
      ],
    )
    equal(d.bound, [])
    await d.go('/new')
    match(d.location.pathname, /^\/studio\/new\/[a-f0-9-]{36}$/)
    equal(d.bound, [
      'book:' + d.location.pathname.slice('/studio/new/'.length),
    ])
  },
)

studio(
  'offers a first book on an empty shelf, in place of its placeholder',
  await desk(''),
  (d) => {
    equal(d.pressable('Start a book').getAttribute('href'), 'studio/new')
    equal(d.root.textContent!.includes('Opening your saved books'), false)
    return Promise.resolve()
  },
)

let level = (id: string, name: string, total: number, days: string[]) => ({
  shipping: { id, name },
  total,
  arrival: { earliest: '2026-12-' + days[0], latest: '2026-12-' + days[1] },
})
let quote = {
  currency: 'USD',
  levels: [
    level('MAIL', 'Standard', 4210, ['18', '22']),
    level('EXPRESS', 'Express (fastest)', 7784, ['14', '15']),
  ],
  expires: 0,
}
let quoted = row('a', prepared)
let previewKey = crypto.randomUUID(), previewDocument = crypto.randomUUID()
let previewed = row('a', {
  book_prepared: {
    document: { ...prepared.book_prepared.document, id: previewDocument },
  },
})
studio(
  'can open and revoke the preview link it creates',
  await desk('/book/a', {
    book: () => previewed,
    'share-preview': () => (previewed = {
      ...previewed,
      book_preview: { key: previewKey, document: previewDocument },
    }),
    'revoke-preview': () => (previewed = { ...previewed, book_preview: null }),
  }),
  async (d) => {
    await d.press('Create preview link')
    equal(d.sent('share-preview'), [{ id: 'a' }])
    equal(
      d.pressable('Open shared preview').getAttribute('href'),
      'preview?book=' + previewKey,
    )
    await d.press('Revoke preview link')
    equal(d.sent('revoke-preview'), [{ id: 'a' }])
    equal(d.pressable('Open shared preview'), undefined)
  },
)
studio(
  'quotes a prepared book for its destination and follows its checkout',
  await desk('/book/a', {
    book: () => quoted,
    quote: () => ({ id: 'q', pending: true }),
    quoting: () => (quoted = { ...quoted, book_quote: { quote } }, quote),
    purchase: () => ({ checkout: 'https://pay.test/a' }),
  }),
  async (d) => {
    equal(d.bound, ['book:a', 'shipping:a'])
    equal(
      d.root.querySelector('img')!.getAttribute('src'),
      './studio/file?id=a&blob=p1',
    )
    equal(
      d.pressable('Open the cover (PDF)').getAttribute('href'),
      './studio/file?id=a&blob=co',
    )
    d.type('name', 'Ada')
    d.type('quantity', '2')
    await d.press('Get the price')
    equal(d.sent('quote'), [{
      id: 'a',
      quantity: 2,
      address: {
        name: 'Ada',
        street1: '',
        street2: '',
        city: '',
        state_code: '',
        postcode: '',
        country_code: 'US',
        phone_number: '',
      },
    }])
    equal([d.sent('quoting'), d.said()], [[{ id: 'a' }], ''])
    match(
      d.root.textContent,
      /Standard · \$42\.10 Estimated delivery .*Dec 18 to .*Dec 22/,
    )
    match(
      d.root.textContent,
      /Express \(fastest\) · \$77\.84 Estimated delivery .*Dec 14 to .*Dec 15/,
    )
    d.pick('shipping', 'EXPRESS')
    await d.press('Continue to payment')
    equal([d.sent('purchase'), d.went], [[{ id: 'a', shipping: 'EXPRESS' }], [
      'https://pay.test/a',
    ]])
  },
)

let progress = held<Json>()
studio(
  'holds a pressed button until its answer',
  await desk('/book/a', {
    book: () =>
      row('a', {
        ...prepared,
        book_receipt: { receipt: { status: 'printing' } },
      }),
    progress: () => progress.promise,
  }),
  async (d) => {
    let button = d.pressable('Check again')
    await d.press('Check again')
    equal(button.disabled, true)
    progress.resolve({})
    await tick()
    equal([button.disabled, d.sent('progress')], [false, [{ id: 'a' }]])
  },
)

let composing = row('a'), asked = 0
studio(
  'asks after a book being prepared until its pages are composed',
  await desk('/book/a', {
    book: () => composing,
    prepare: () => ({ pending: true }),
    preparation: () =>
      ++asked < 2 ? { pending: true } : (composing = row('a', prepared), {}),
  }),
  async (d) => {
    await d.press('Preview my book')
    equal([d.said(), asked], ['Laying out your pages…', 1])
    await d.time.advance(1000)
    await tick()
    equal([asked, d.bound, d.said()], [2, ['book:a', 'shipping:a'], ''])
  },
)

studio(
  'keeps the draft open and shows the preparation refusal and PDF help',
  await desk('/book/a', {
    prepare: () => ({ pending: true }),
    preparation: () => ({ error: 'Use a sharper picture on page 2.' }),
  }),
  async (d) => {
    d.type('markdown', 'The book stays here.')
    await d.press('Preview my book')
    equal(d.field('markdown').value, 'The book stays here.')
    equal(d.said()?.includes('Use a sharper picture on page 2.'), true)
    equal(
      d.root.querySelector('[role=status] a')?.getAttribute('href'),
      'send-your-book',
    )
    equal(d.pressable('Preview my book').disabled, false)
  },
)

let refusals = [{ error: 'Sign in to save.' }, { error: {} }]
studio(
  'says a refusal in its words, or that the text is kept',
  await desk(undefined, { save: () => refusals.shift() }),
  async (d) => {
    await d.press('Save draft')
    equal(d.said(), 'Sign in to save.')
    await d.press('Save draft')
    equal(d.said(), 'That didn’t go through. Your text is still here.')
  },
)
