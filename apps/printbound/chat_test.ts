import { equal, ok, test, tick } from '@yaks/testing'
import { heldDrafts } from '@yaks/ux'
import { parseHTML } from 'linkedom'
import { render } from 'preact'
import type { Author } from './author.ts'
import { start } from './chat-view.ts'
import type { photoPicker } from '@yaks/print/photo-client'
import { site } from './site.ts'
import { relative } from '@yaks/store/request'
import { released } from './storefront_fixture.ts'

let base = 'https://checks.yaks.app/printbound/'
let address = base + 'make-your-book'
let book = crypto.randomUUID()
let checkout = base + 'checkout?book=' + crypto.randomUUID()
let empty: Author = { book: '', pending: false, ready: false, lines: [] }
let draft: Author = {
  book,
  pending: false,
  ready: true,
  lines: [
    {
      id: crypto.randomUUID(),
      role: 'user',
      body: 'A lost mitten',
      photos: [base + 'photo'],
    },
    {
      id: crypto.randomUUID(),
      role: 'assistant',
      body:
        'Try this.\n\nPage 2\nWhere’s my mitten?\nPicture: Nell searches her pocket.\n\nPage 3\nAchoo!\nPicture: A mouse peeks out of a mitten.\n\nAny changes?',
      photos: [],
    },
  ],
}

let drawn = (take: number): Author => ({
  ...draft,
  lines: [draft.lines[0], { ...draft.lines[1], sheet: base + 'sheet/' + take }],
})

let visit = async (initial: Author = empty, picker?: typeof photoPicker) => {
  let page = await site(
    relative(new Request(address, { headers: { 'x-yak-app': 'printbound' } })),
    { FILES: released },
  )
  let { document, Event } = parseHTML(await page!.text())
  ok(document.querySelector(`script[src="${base}chat.ts"]`))
  let root = document.querySelector<HTMLElement>('#chat')!
  equal(root.dataset.base, base)
  let global = globalThis as { document?: unknown }
  let old = global.document
  global.document = document
  let posts: FormData[] = [], visits: string[] = [], drafts = heldDrafts()
  let saved = initial
  let open = async (url = new URL(address)) => {
    render(null, root)
    await start(root, {
      url,
      base,
      drafts,
      picker,
      remember: (url) => visits.push(url.href),
      go: (url) => visits.push(url),
      fetch: (target, init) => {
        equal(target.pathname, '/printbound/author')
        if (!init) {
          if (target.search) equal(target.searchParams.get('book'), book)
          return Promise.resolve(Response.json(saved))
        }
        let body = init.body as FormData
        posts.push(body)
        if (body.get('message') === 'fail') {
          return Promise.resolve(
            Response.json({ error: 'Try again.' }, { status: 422 }),
          )
        }
        if (body.get('action') === 'checkout') {
          return Promise.resolve(
            Response.json({ ...saved, checkout }),
          )
        }
        saved = body.has('references') || body.get('action') === 'revise'
          ? drawn(posts.length)
          : draft
        return Promise.resolve(Response.json(saved))
      },
    })
  }
  await open()
  let field = (name: string) =>
    root.querySelector<HTMLInputElement>(`[name="${name}"]`)!
  let fire = async (node: Element, type: string) => {
    node.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
    await tick()
  }
  return {
    posts,
    visits,
    field,
    fire,
    root,
    type: async (text: string) => {
      field('message').value = text
      await fire(field('message'), 'input')
    },
    send: async (name = 'message') => {
      await fire(field(name).closest('form')!, 'submit')
    },
    reload: () => open(new URL(visits.at(-1)!)),
    [Symbol.dispose]: () => {
      render(null, root)
      global.document = old
    },
  }
}

test('a visitor develops a draft with Astra, comes back, changes the story and orders from that conversation', async () => {
  using p = await visit()
  equal(p.field('email'), null)
  equal(p.root.querySelector('[data-photos]'), null)
  ok(p.root.textContent!.includes('words alone'))
  await p.type('A lost mitten')
  await p.send()
  equal(p.posts[0].get('message'), 'A lost mitten')
  equal(p.visits, [address + '?book=' + book])
  equal(p.field('message').value, '')
  equal(p.root.querySelectorAll('article').length, 2)
  ok(p.root.textContent!.includes('Achoo!'))
  await p.type('Make the mouse a fox.')
  await p.reload()
  equal(p.field('message').value, 'Make the mouse a fox.')
  await p.send()
  equal(p.posts[1].get('book'), book)
  equal(p.posts[1].get('message'), 'Make the mouse a fox.')
  p.field('email').value = 'parent@example.org'
  await p.send('email')
  equal(Object.fromEntries(p.posts[2]), {
    book,
    action: 'checkout',
    email: 'parent@example.org',
  })
  equal(p.visits.at(-1), checkout)
})

test('a photo can start the story after consent and the receipt stays until Astra accepts it', async () => {
  let references = {
    draft: crypto.randomUUID(),
    photos: ['a'.repeat(64)],
    consent: true as const,
  }
  let consent = false
  let resets = 0
  let pasted: File[] = []
  using p = await visit(
    { ...empty, photosReady: true, photoScope: 'owner' },
    () => ({
      add(files) {
        pasted = files
      },
      value: () =>
        consent
          ? Promise.resolve(references)
          : Promise.reject(new Error('Please confirm permission.')),
      reset() {
        resets++
        return Promise.resolve()
      },
      close() {},
    }),
  )
  let photo = new File(['image'], 'nell.png', { type: 'image/png' })
  let message = p.field('message')
  let paste = new message.ownerDocument.defaultView!.Event('paste', {
    bubbles: true,
    cancelable: true,
  })
  Object.assign(paste, { clipboardData: { files: [photo] } })
  message.dispatchEvent(paste)
  equal(pasted, [photo])
  await p.send()
  equal(p.posts.length, 0)
  ok(p.root.textContent!.includes('confirm permission'))
  consent = true
  await p.type('fail')
  await p.send()
  equal(resets, 0)
  await p.type('')
  await p.send()
  equal(resets, 1)
  equal(Object.fromEntries(p.posts[1]), {
    message: '',
    references: JSON.stringify(references),
  })
  equal(p.root.querySelector('img')!.getAttribute('src'), base + 'photo')
  ok(
    p.root.querySelector(`a[href="${base}sheet/2"] img[src="${base}sheet/2"]`),
  )
})

test('a saved request changes the character sheet once, then the conversation continues', async () => {
  using p = await visit(drawn(0))
  let revise = p.field('revise')
  revise.checked = true
  await p.fire(revise, 'change')
  let messageText = 'Give Nell red mittens.'
  await p.type(messageText)
  await p.reload()
  await p.send()
  equal(Object.fromEntries(p.posts[0]), {
    book,
    action: 'revise',
    message: messageText,
  })
  ok(
    p.root.querySelector(`a[href="${base}sheet/1"] img[src="${base}sheet/1"]`),
  )
  await p.type('Can the mouse save the day?')
  await p.send()
  equal(p.posts[1].has('action'), false)
})

test('drawing or retrying the sheet holds checkout and leaves the next message alone', async () => {
  {
    using p = await visit({ ...draft, ready: false, drawing: true })
    ok(p.root.textContent!.includes('drawing your character sheet'))
    equal(p.field('email'), null)
    let said = 'It’s for Eva, who just became a big sister.'
    await p.type(said)
    equal(
      p.root.querySelector('button[type="submit"]')!.hasAttribute('disabled'),
      false,
    )
    await p.send()
    equal(p.posts[0].get('message'), said)
  }
  using p = await visit({ ...draft, sheetFailed: true })
  equal(p.field('email'), null)
  await p.type('A dragon has the other mitten.')
  let retry = [...p.root.querySelectorAll('button')].find((node) =>
    node.textContent!.includes('Try drawing')
  )!
  await p.fire(retry, 'click')
  equal(Object.fromEntries(p.posts[0]), { book, action: 'revise' })
  equal(p.field('message').value, 'A dragon has the other mitten.')
  ok(p.root.querySelector(`img[src="${base}sheet/1"]`))
})

test('a new upload must be sent to Astra before checkout, and a paid book reopens at the order', async () => {
  {
    using p = await visit(
      { ...draft, photosReady: true, photoScope: 'owner' },
      (_host, _base, _place, scope, _browser, count) => {
        equal(scope, 'owner')
        equal(count, 2)
        return {
          add() {},
          value: () =>
            Promise.resolve({
              draft: crypto.randomUUID(),
              photos: ['b'.repeat(64)],
              consent: true,
            }),
          close() {},
          reset: () => Promise.resolve(),
        }
      },
    )
    await p.send('email')
    equal(p.posts.length, 0)
    ok(p.root.textContent!.includes('Send or clear'))
  }
  using p = await visit({
    ...draft,
    photosReady: true,
    photoScope: 'owner',
    locked: true,
    checkout,
  })
  equal(p.field('message'), null)
  equal(p.field('email'), null)
  equal(p.root.querySelector('[data-photos]'), null)
  ok(p.root.querySelector(`a[href="${checkout}"]`))
})

test('a refused message stays in the composer and never becomes an order', async () => {
  using p = await visit(draft)
  await p.type('fail')
  await p.send()
  equal(p.field('message').value, 'fail')
  ok(p.root.textContent!.includes('Try again.'))
  await p.send('email')
  equal(p.posts.length, 1)
})

test('a failed reply can be dismissed and the same book continued', async () => {
  let error = 'Astra couldn’t reply.'
  using p = await visit({
    ...draft,
    lines: draft.lines.slice(0, 1),
    ready: false,
    error,
  })
  ok(p.root.textContent!.includes(error))
  await p.fire(
    p.root.querySelector('[data-error-dismiss]:not([hidden])')!,
    'click',
  )
  equal(p.root.textContent!.includes(error), false)
  ok(p.root.textContent!.includes('A lost mitten'))
  await p.type('Try again.')
  await p.send()
  equal(p.posts[0].get('book'), book)
  ok(p.root.textContent!.includes('Achoo!'))
})

test('when every photo expires the old sheet stays in chat and the story can continue without it', async () => {
  let old = drawn(1)
  using p = await visit({
    ...old,
    lines: old.lines.map((line) => ({ ...line, photos: [] })),
  })
  ok(p.root.querySelector(`img[src="${base}sheet/1"]`))
  ok(p.root.textContent!.includes('photos expired'))
  equal(p.field('revise'), null)
  ok(p.field('email'))
  await p.type('Use the story alone.')
  await p.send()
  equal(p.posts[0].has('action'), false)
})

test('Astra’s replies are drawn as Markdown', async () => {
  using p = await visit({
    ...draft,
    lines: [draft.lines[0], {
      ...draft.lines[1],
      body:
        'Check **“Redraw the character sheet”** with *your* next message.\n\n- Eva\n- Elijah',
    }],
  })
  equal(
    p.root.querySelector('strong')!.textContent,
    '“Redraw the character sheet”',
  )
  equal(p.root.querySelector('em')!.textContent, 'your')
  equal([...p.root.querySelectorAll('li')].map((li) => li.textContent), [
    'Eva',
    'Elijah',
  ])
  ok(!p.root.textContent!.includes('**'))
})
