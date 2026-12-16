/** Submit draws Locust Grove's Kids Club and membership card forms from
 * their door's answer, as a person on a phone would fill them in. */
import { equal, test, until } from '@yaks/testing'
import { IDBFactory } from 'fake-indexeddb'
import { type FileOptions } from './file.ts'
import { type Bundle, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { client } from '@yaks/client'
import { desk, draftDoc, type Drafts, drafts, type Stash } from '@yaks/draft'
import { loadVocab } from '@yaks/vocab'
import { type Host, Ux } from '@yaks/ux'
import { type Answers, type Question, SIGNS, type Signs } from '@yaks/forms'
import { createElement as h, type ReactNode } from 'react'
import { render } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'
import { JSDOM } from 'jsdom'
import { mount } from '../tui/testing.ts'
import { Submit, submitAt, submitOf } from '@yaks/ux'
import { type Door, fill, returned, type Upload } from './fill.ts'

let ask = (
  eid: string,
  kind: Question['question']['kind'],
  label: string,
  more: Partial<Question['question']> = {},
): Question => ({
  entity: { eid },
  question: { form: 'kids', label, kind, ...more },
})

let kids: Door = {
  doc: { title: 'Kids Club', body: 'Wednesdays at 6:30.\n\nAges 4 to 12.' },
  form: { thanks: 'See you Wednesday!' },
  open: true,
  questions: [
    ask('parent', 'line', 'Your name', { required: true }),
    ask('phone', 'phone', 'Your phone', { required: true, order: 1 }),
    ask('children', 'repeat', 'Child', { required: true, order: 2 }),
    ask('name', 'line', 'Name', { within: 'children', required: true }),
    ask('born', 'date', 'Birthday', { within: 'children', order: 1 }),
    ask('allergic', 'choose', 'Any allergies?', {
      within: 'children',
      order: 2,
      choices: ['Yes', 'No'],
      required: true,
    }),
    ask('allergies', 'lines', 'Which?', {
      within: 'children',
      order: 3,
      required: true,
      when: { question: 'allergic', is: 'Yes' },
    }),
    ask('pickup', 'repeat', 'Pickup person', {
      order: 3,
      hint: 'Anyone else who may take your children home.',
    }),
    ask('who', 'line', 'Name', { within: 'pickup', required: true }),
  ],
}

let card: Door = {
  doc: { title: 'Membership card' },
  form: { closed: 'Cards are back in January.' },
  open: true,
  questions: [
    ask('name', 'line', 'Name', { required: true }),
    ask('email', 'email', 'Email', { order: 1 }),
    ask('address', 'address', 'Address', { order: 2 }),
    ask('next', 'choices', 'Next steps', {
      order: 3,
      choices: ['Baptism', 'Membership class', 'Serving', 'Church directory'],
    }),
    ask('texts', 'check', 'Announcements by text', { order: 4 }),
  ],
}

// What a page says, each text a word apart, as a reader sees it.
let words = (el: Node): string =>
  [...el.childNodes].map((n) =>
    n.nodeType == 3 ? n.textContent!.trim() : words(n)
  ).filter(Boolean).join(' ')

let { window } = new JSDOM('<html><body><main></main></body></html>', {
  url: 'https://church.example/join',
})
let { document, Event } = window

// A page holding one Submit: its state kept as the page graph would keep it,
// its door answered by the given rows, and every send remembered.
let vocab = loadVocab([draftDoc])
let hosted = (typed: Drafts, child: ReactNode) => {
  let host: Host = {
    drafts: typed,
    vocab,
    front: {
      mutate: () => {},
      watch: () => ({ value: [], subscribe: () => () => {} }),
      ent: () => undefined,
    },
    write: () => {},
    name: (eid) => eid,
    id: (b) => b.entity.eid,
    kind: () => 'form',
    when: (at) => at,
    find: () => Promise.resolve([]),
  }
  return h(Ux, { host }, child)
}
let store = client(vocab, [drafts()], { vault: false, wireVault: false })
let own = () => {
  let by = mint()
  return desk(store, { by: () => by })
}
let page = async (
  door: Door | string,
  refuse?: string | Promise<string | undefined>,
  feedback?: object,
  typed = own(),
  at = '/directory/api/form/kids-club',
  upload?: Upload,
  files?: FileOptions,
) => {
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let location = Object.getOwnPropertyDescriptor(globalThis, 'location')
  let history = Object.getOwnPropertyDescriptor(globalThis, 'history')
  let url = new URL('https://church.example/join?sent=unrelated#card')
  if (feedback) url.searchParams.set('yak-form', JSON.stringify(feedback))
  Object.defineProperty(globalThis, 'location', {
    value: {
      get href() {
        return url.href
      },
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'history', {
    value: {
      replaceState: (_state: unknown, _unused: string, href: string) => {
        url = new URL(href)
      },
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let root = document.querySelector('main')!
  let e: Bundle = { entity: { eid: submitAt(at) } }
  let sent: Answers[] = [], signs: Signs[] = [], reads: string[] = []
  let draw = () =>
    render(
      h(
        Submit<Door>,
        fill({
          at,
          e,
          drafts: typed,
          onChange: (b) => {
            equal(b.entity.eid, submitAt(at))
            e = b
            queueMicrotask(draw)
          },
          upload,
          files,
          read: (to) => (reads.push(to), Promise.resolve(door)),
          send: (to, answers, said = {}) => (
            equal(to, at),
              sent.push(answers),
              signs.push(said),
              Promise.resolve(refuse)
          ),
        }),
      ),
      root,
    )
  let settle = () => act(() => new Promise((r) => setTimeout(r, 0)))
  await act(draw)
  await settle()
  let $ = (css: string) => root.querySelector(css) as HTMLInputElement
  let $$ = (css: string) =>
    [...root.querySelectorAll(css)] as HTMLInputElement[]
  let fire = async (el: Element, type: string) => {
    el.dispatchEvent(new Event(type, { bubbles: true }))
    await settle()
  }
  return {
    root,
    sent,
    signs,
    reads,
    $,
    $$,
    state: () => submitOf<Door>(e),
    url: () => url,
    text: () => words(root),
    names: () =>
      $$('[name]').filter((el) => !el.closest('.Form_Trap'))
        .map((el) => el.getAttribute('name')),
    type: async (name: string, value: string) => {
      let el = $(`[name="${name}"]`)
      el.value = value
      await fire(el, 'input')
    },
    pick: async (name: string, value: string) => {
      await act(() =>
        $([`[name="${name}"]`, `[value="${value}"]`].join('')).click()
      )
      await settle()
    },
    press: async (said: string, within = 'form') =>
      await fire(
        [...root.querySelector(within)!.querySelectorAll('button')]
          .find((b) => b.textContent == said)!,
        'click',
      ),
    file: async (name: string, chosen: File) => {
      let el = $(`[name="${name}"]`)
      Object.defineProperty(el, 'files', {
        value: [chosen],
        configurable: true,
      })
      await fire(el, 'change')
    },
    settle,
    submit: async () => await fire($('form'), 'submit'),
    [Symbol.asyncDispose]: async () => {
      await act(() => render(null, root))
      typed.close()
      if (prior) Object.defineProperty(globalThis, 'document', prior)
      else Reflect.deleteProperty(globalThis, 'document')
      if (location) Object.defineProperty(globalThis, 'location', location)
      else Reflect.deleteProperty(globalThis, 'location')
      if (history) Object.defineProperty(globalThis, 'history', history)
      else Reflect.deleteProperty(globalThis, 'history')
    },
  }
}

test('a standalone form recovers the draft kept by the previous component', async () => {
  let typed = own()
  let place = `signup:${
    derivedEid('Signup|https://church.example/directory/api/form/kids-club')
  }`
  typed.type(place, JSON.stringify({ name: 'Ruth', texts: true }))
  await using p = await page(card, undefined, undefined, typed)
  equal(p.$('[name=name]').value, 'Ruth')
  equal(p.$('[name=texts]').checked, true)
  await p.submit()
  equal(p.sent, [{ name: 'Ruth', texts: true }])
  equal(typed.text(place), '')
})

test('a sending carries how long it took and the field people never see', async () => {
  await using p = await page(card)
  let trap = p.$(`[name="${SIGNS.trap}"]`)
  equal(trap.closest('.Form_Trap')?.getAttribute('aria-hidden'), 'true')
  equal(trap.getAttribute('tabindex'), '-1')
  await p.type('name', 'Ruth')
  await p.submit()
  let [{ trap: left, took }] = p.signs
  equal([left, typeof took == 'number' && took >= 0], ['', true])
  await p.press('Fill it in again', 'section')
  await p.type('name', 'Bot')
  p.$(`[name="${SIGNS.trap}"]`).value = 'https://spam.example'
  await p.submit()
  equal(p.signs[1].trap, 'https://spam.example')
})

test('native return feedback shows thanks once, and preserves unrelated page state', async () => {
  await using p = await page({ ...card, open: false }, undefined, {
    at: 'https://church.example/directory/api/form/kids-club',
    sent: true,
  })
  equal(
    p.text(),
    'Membership card Thank you. Your answers are in. Fill it in again',
  )
  equal(p.url().href, 'https://church.example/join?sent=unrelated#card')
  await p.press('Fill it in again', 'section')
  equal(p.state().sent, false)
  equal(p.text(), 'Membership card Cards are back in January.')
})

test('native refusals remain visible when the form is now closed', async () => {
  await using p = await page({ ...card, open: false }, undefined, {
    at: 'https://church.example/directory/api/form/kids-club',
    said: 'This form is closed or full.',
  })
  equal(p.$('[role=alert]').textContent, 'This form is closed or full.')
})

test('native feedback belongs only to the posted door', () => {
  let url = new URL('https://church.example/join')
  url.searchParams.set(
    'yak-form',
    JSON.stringify({
      at: 'https://elsewhere.example/api/form/kids-club',
      sent: true,
    }),
  )
  equal(returned('/api/form/kids-club', url.href), undefined)
  url.searchParams.set(
    'yak-form',
    JSON.stringify({
      at: 'https://church.example/directory/api/form/kids-club',
      sent: true,
    }),
  )
  equal(
    returned(
      './api/form/kids-club',
      url.href,
      'https://church.example/directory/',
    ),
    { sent: true },
  )
  url.searchParams.set('yak-form', 'invalid')
  equal(returned('/api/form/kids-club', url.href), undefined)
})

test('Kids Club asks for each child, shows a question only for its answer, and sends what shows', async () => {
  await using p = await page(kids)
  equal(p.reads, ['/directory/api/form/kids-club'])
  equal(p.$('h2').textContent, 'Kids Club')
  equal(p.$$('.Body p').map((el) => el.textContent), [
    'Wednesdays at 6:30.',
    'Ages 4 to 12.',
  ])
  equal(p.$('form').getAttribute('action'), '/directory/api/form/kids-club')
  equal(p.$('form').getAttribute('method'), 'post')
  // A required repeat starts with one child; an optional one with none.
  equal(p.names(), [
    'parent',
    'phone',
    'children.0.name',
    'children.0.born',
    'children.0.allergic',
    'children.0.allergic',
  ])
  equal(p.$('[name=phone]').getAttribute('type'), 'tel')
  equal(p.$('[name="children.0.born"]').getAttribute('type'), 'date')
  equal(p.$('[name=parent]').hasAttribute('required'), true)
  equal(p.text().includes('Pickup person (optional)'), true)
  equal(
    p.text().includes('Anyone else who may take your children home.'),
    true,
  )

  await p.submit()
  equal(p.sent, [], 'nothing is sent while a required answer is owed')
  equal(p.$$('.Notice-negative').length > 1, true)

  await p.type('parent', 'Ruth')
  await p.type('phone', '555-0100')
  await p.type('children.0.name', 'Ada')
  await p.pick('children.0.allergic', 'Yes')
  equal(p.names().includes('children.0.allergies'), true)
  await p.type('children.0.allergies', 'peanuts')
  await p.press('Add another')
  await p.type('children.1.name', 'Sam')
  await p.pick('children.1.allergic', 'No')
  equal(p.names().includes('children.1.allergies'), false)
  await p.press('Add')
  await p.type('pickup.0.who', 'Grandma Jo')
  let pickup = '[aria-labelledby$="-pickup-label"]'
  await p.press('Add another', pickup)
  equal(p.$$('[name^=pickup]').length, 2)
  await p.press('Remove', '[aria-label="Pickup person 2"]')
  equal(p.names().filter((n) => n?.startsWith('pickup')), ['pickup.0.who'])
  // Changing the first child's answer hides its follow-up, and the hidden
  // answer is not sent.
  await p.pick('children.0.allergic', 'No')
  await p.pick('children.0.allergic', 'Yes')
  await p.type('children.0.allergies', 'peanuts')
  await p.pick('children.1.allergic', 'Yes')
  await p.type('children.1.allergies', 'cats')
  await p.pick('children.1.allergic', 'No')

  await p.submit()
  equal(p.sent, [{
    parent: 'Ruth',
    phone: '555-0100',
    children: [
      { name: 'Ada', allergic: 'Yes', allergies: 'peanuts' },
      { name: 'Sam', allergic: 'No' },
    ],
    pickup: [{ who: 'Grandma Jo' }],
  }])
  equal(p.text(), 'Kids Club See you Wednesday! Fill it in again')
  await p.press('Fill it in again', 'section')
  equal(p.$('[name=parent]').value, '')
  equal(p.names().includes('children.0.name'), true)
})

test('a membership card: boxes to tick, a postal address, and a refusal in the door’s words', async () => {
  await using p = await page(card, 'This form is closed or full.')
  equal(p.$('[name=email]').getAttribute('type'), 'email')
  equal(p.$('[name=address]').tagName, 'TEXTAREA')
  equal(p.$('[name=address]').getAttribute('autocomplete'), 'street-address')
  equal(p.$$('[name=next]').map((el) => el.getAttribute('type')), [
    'checkbox',
    'checkbox',
    'checkbox',
    'checkbox',
  ])
  await p.type('name', 'Ruth')
  await p.pick('next', 'Serving')
  await p.pick('next', 'Baptism')
  await p.pick('next', 'Church directory')
  await p.pick('next', 'Church directory')
  await p.pick('texts', 'true')
  await p.type('email', 'ruth@example.com')
  await p.type('email', '')
  await p.submit()
  equal(p.sent, [{ name: 'Ruth', next: ['Baptism', 'Serving'], texts: true }])
  equal(p.$('[role=alert]').textContent, 'This form is closed or full.')
  equal(p.state().sent, undefined)
  equal(p.$('[name=name]').value, 'Ruth', 'a refusal keeps what was typed')
})

test('a closed form says its own words, and an unread one offers to try again', async () => {
  {
    await using p = await page({ ...card, open: false })
    equal(p.text(), 'Membership card Cards are back in January.')
    equal(p.$('form'), null)
  }
  {
    await using p = await page({ ...kids, form: {}, open: false })
    equal(p.text(), 'Kids Club This form is closed.')
  }
  {
    await using p = await page('There is no such form.')
    equal(p.$('[role=alert]').textContent, 'There is no such form.')
    await p.press('Try again', 'section')
    equal(p.reads.length, 2)
  }
})

// Reloading opens another desk over the same store and synchronous recovery.
let recovery = (): Stash => {
  let items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
}
let returning = (offline = false) => {
  let by = mint(), stash = recovery()
  let line = offline
    ? { watch: store.watch, mutate: () => new Promise<Bundle[]>(() => {}) }
    : store
  return Object.assign(() => desk(line, { by: () => by, stash, pace: 0 }), {
    by,
  })
}

test('a closed tab recovers unsent repeated and conditional answers before the store accepts them', async () => {
  let open = returning(true)
  {
    await using p = await page(kids, undefined, undefined, open())
    await p.type('parent', 'Ruth')
    await p.type('children.0.name', 'Ada')
    await p.pick('children.0.allergic', 'Yes')
    await p.type('children.0.allergies', 'peanuts')
    await p.press('Add another')
    await p.type('children.1.name', 'Sam')
    await p.pick('children.1.allergic', 'No')
  }
  {
    await using p = await page(kids, undefined, undefined, open())
    equal(p.$('[name=parent]').value, 'Ruth')
    equal(p.$('[name="children.0.name"]').value, 'Ada')
    equal(p.$('[name="children.0.allergies"]').value, 'peanuts')
    equal(p.$('[name="children.1.name"]').value, 'Sam')
    equal(
      p.$('[name="children.1.allergic"][value=No]').checked,
      true,
    )
    equal(p.state().values?.parent, 'Ruth')
  }
})

test('a refusal keeps text, choices and checkboxes through reload; acceptance clears them', async () => {
  let open = returning()
  {
    await using p = await page(card, 'Try again.', undefined, open())
    await p.type('name', 'Ruth')
    await p.pick('next', 'Serving')
    await p.pick('texts', 'true')
    await p.submit()
    equal(p.$('[role=alert]').textContent, 'Try again.')
  }
  {
    await using p = await page(card, undefined, undefined, open())
    equal(p.$('[name=name]').value, 'Ruth')
    equal(p.$('[name=next][value=Serving]').checked, true)
    equal(p.$('[name=texts]').checked, true)
    await p.submit()
    equal(
      p.text(),
      'Membership card Thank you. Your answers are in. Fill it in again',
    )
  }
  {
    await using p = await page(card, undefined, undefined, open())
    equal(p.$('[name=name]').value, '')
    equal(p.$('[name=next][value=Serving]').checked, false)
    equal(p.$('[name=texts]').checked, false)
  }
})

test('typing while a send waits remains a draft after that send succeeds', async () => {
  let finish!: (said?: string) => void
  let answer = new Promise<string | undefined>((resolve) => finish = resolve)
  let open = returning()
  {
    await using p = await page(card, answer, undefined, open())
    await p.type('name', 'Ruth')
    await p.submit()
    let peer = open()
    let held = store.watch(`.draft.by=${open.by}`)
    let place = (held.value[0].draft as { place: string }).place
    peer.type(place, JSON.stringify({ name: 'Ruth Jones' }))
    held.close()
    peer.close()
    await p.settle()
    finish()
    await p.settle()
    equal(p.sent, [{ name: 'Ruth' }])
    await p.press('Fill it in again', 'section')
    equal(p.$('[name=name]').value, 'Ruth Jones')
  }
  {
    await using p = await page(card, undefined, undefined, open())
    equal(p.$('[name=name]').value, 'Ruth Jones')
  }
})

test('native acceptance clears its draft, while native refusal leaves it available', async () => {
  let open = returning()
  let at = 'https://church.example/directory/api/form/kids-club'
  {
    await using p = await page(card, undefined, undefined, open())
    await p.type('name', 'Ruth')
  }
  {
    await using p = await page(
      card,
      undefined,
      { at, said: 'Try again.' },
      open(),
    )
    equal(p.$('[name=name]').value, 'Ruth')
  }
  {
    await using p = await page(card, undefined, { at, sent: true }, open())
    equal(
      p.text(),
      'Membership card Thank you. Your answers are in. Fill it in again',
    )
  }
  {
    await using p = await page(card, undefined, undefined, open())
    equal(p.$('[name=name]').value, '')
  }
})

test('drafts follow the resolved form door, across spelling changes and apart from other apps', async () => {
  let open = returning()
  {
    await using p = await page(
      card,
      undefined,
      undefined,
      open(),
      './api/form/card',
    )
    await p.type('name', 'Ruth')
  }
  {
    await using p = await page(
      card,
      undefined,
      undefined,
      open(),
      'https://church.example/api/form/card',
    )
    equal(p.$('[name=name]').value, 'Ruth')
  }
  {
    await using p = await page(
      card,
      undefined,
      undefined,
      open(),
      '/directory/api/form/card',
    )
    equal(p.$('[name=name]').value, '')
  }
})

test('a terminal draws the same form from the same state', async () => {
  let typed = own()
  let e: Bundle = {
    entity: { eid: submitAt('./api/form/card') },
    Submit: { content: card },
  }
  let App = () =>
    hosted(
      typed,
      h(
        Submit<Door>,
        fill({ at: './api/form/card', e, onChange: (b) => e = b }),
      ),
    )
  let ui = await mount(App, 40, 30)
  try {
    let text = ui.text()
    for (let words of ['Membership card', 'Name', 'Next steps', 'Send']) {
      equal(text.includes(words), true, words)
    }
  } finally {
    ui.free()
    typed.close()
  }
})

let files: Door = {
  form: {},
  open: true,
  questions: [
    ask('people', 'repeat', 'Person', { required: true }),
    ask('resume', 'file', 'Resume', { required: true, within: 'people' }),
  ],
}

test('a chosen file becomes its repeat answer, while pending uploads hold editing and sending', async () => {
  let pending = Promise.withResolvers<{ eid: string } | string>()
  let calls: unknown[] = []
  await using p = await page(
    files,
    undefined,
    undefined,
    own(),
    undefined,
    (at, question, file) => {
      calls.push([at, question, file.name])
      return pending.promise
    },
  )
  await p.submit()
  equal(p.sent, [])
  await p.press('Add another')
  let chosen = new File(['resume'], 'résumé.pdf', { type: 'application/pdf' })
  await p.file('people.1.resume', chosen)
  equal(calls, [['/directory/api/form/kids-club', 'resume', 'résumé.pdf']])
  equal(p.state().sending, true)
  equal(p.$$('input, button').every((el) => el.hasAttribute('disabled')), true)
  await p.press('Remove', '[aria-label="Person 1"]')
  await p.submit()
  equal(p.sent, [])
  pending.resolve({ eid: 'file-reference' })
  await p.settle()
  equal(p.state().values, { people: [{}, { resume: 'file-reference' }] })
  equal(p.$('[name="people.1.resume"]').hasAttribute('required'), false)
  await p.file('people.0.resume', chosen)
  await p.submit()
  equal(p.sent, [{
    people: [{ resume: 'file-reference' }, { resume: 'file-reference' }],
  }])
})

test('a refused file upload keeps the form and lets the same file be tried again', async () => {
  let calls = 0
  await using p = await page(
    files,
    undefined,
    undefined,
    own(),
    undefined,
    () =>
      Promise.resolve(
        ++calls == 1 ? 'This file is too large.' : { eid: 'retry' },
      ),
  )
  let chosen = new File(['file'], 'photo.png')
  await p.file('people.0.resume', chosen)
  equal(p.$('[role=alert]').textContent, 'This file is too large.')
  equal(p.state().sending, false)
  await p.submit()
  equal(p.sent, [])
  await p.file('people.0.resume', chosen)
  await p.submit()
  equal(p.sent, [{ people: [{ resume: 'retry' }] }])
})

test('a failed replacement leaves the previous file attached and the form usable', async () => {
  let open = returning()
  {
    await using p = await page(
      files,
      undefined,
      undefined,
      open(),
      undefined,
      (_at, _question, file) => {
        if (file.name == 'new.pdf') throw new Error('Provider offline')
        return Promise.resolve({ eid: 'kept-file' })
      },
    )
    await p.file('people.0.resume', new File(['first'], 'resume.pdf'))
    await p.file('people.0.resume', new File(['second'], 'new.pdf'))
    equal(p.state().sending, false)
    equal(p.$('[role=alert]').textContent?.includes('new.pdf'), true)
    equal(p.$('[role=alert]').textContent?.includes('Provider offline'), false)
  }
  await using p = await page(files, undefined, undefined, open())
  await p.submit()
  equal(p.sent, [{ people: [{ resume: 'kept-file' }] }])
})

test('an uploaded file answer survives closing its tab', async () => {
  let open = returning()
  {
    await using p = await page(
      files,
      undefined,
      undefined,
      open(),
      undefined,
      () => Promise.resolve({ eid: 'kept-file' }),
    )
    await p.file('people.0.resume', new File(['file'], 'resume.pdf'))
  }
  {
    await using p = await page(files, undefined, undefined, open())
    equal(p.state().values, { people: [{ resume: 'kept-file' }] })
    equal(p.$('[name="people.0.resume"]').hasAttribute('required'), false)
  }
})

test('a draft resumes its own file answers on reopening without holding other edits', async () => {
  let open = returning(true)
  let sent: Request[] = []
  let online = false
  let sha = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
  let options: FileOptions = {
    indexedDB: new IDBFactory(),
    online: () => online,
    events: new EventTarget(),
    request: (at, init) => {
      sent.push(new Request(at, init))
      return Promise.resolve(
        Response.json(
          sent.length == 1
            ? { part: 8388608, need: [1] }
            : init?.method == 'PUT'
            ? { n: 1 }
            : {
              eid: sha,
              attachment: 'use',
              url: '/private/file',
              mime: 'text/plain',
              bytes: 5,
            },
        ),
      )
    },
  }
  let form = {
    ...files,
    questions: [...files.questions, ask('note', 'line', 'Note')],
  }
  let visit = (owner = open()) =>
    page(
      form,
      undefined,
      undefined,
      owner,
      'https://other.example/app/api/form/signup',
      undefined,
      options,
    )
  {
    await using p = await visit()
    await p.file(
      'people.0.resume',
      new File(['hello'], 'exam.txt', { type: 'text/plain' }),
    )
    await until(() => p.text().includes('Saved on this device.'))
    await p.type('note', 'still editing')
    equal(p.$('[name=note]').disabled, false)
    equal(p.$('[type=submit]').disabled, true)
  }
  online = true
  {
    await using p = await visit(own())
    equal(p.text().includes('exam.txt'), false)
    equal(sent.length, 0)
  }
  await using p = await visit()
  await until(() =>
    p.text().includes('File uploaded.') && !p.$('[type=submit]').disabled
  )
  equal(
    sent.map((r) => r.url),
    [sha, sha + '/1', sha].map((path) =>
      'https://other.example/app/api/blob/' + path +
      '?form=signup&question=resume'
    ),
  )
  equal(await sent[1].text(), 'hello')
  await p.submit()
  equal(p.sent, [{ note: 'still editing', people: [{ resume: sha }] }])
})

test('cancelling an offline replacement keeps the previous answer', async () => {
  let open = returning(true)
  {
    await using p = await page(
      files,
      undefined,
      undefined,
      open(),
      undefined,
      () => Promise.resolve({ eid: 'first' }),
    )
    await p.file('people.0.resume', new File(['first'], 'first.pdf'))
  }
  let options = {
    indexedDB: new IDBFactory(),
    online: () => false,
    events: new EventTarget(),
  }
  await using p = await page(
    files,
    undefined,
    undefined,
    open(),
    undefined,
    undefined,
    options,
  )
  await p.file('people.0.resume', new File(['next'], 'replace.pdf'))
  await until(() => p.text().includes('Cancel upload'))
  await p.submit()
  equal(p.sent, [])
  await p.press('Cancel upload')
  await until(() => !p.$('[type=submit]').disabled)
  await p.submit()
  equal(p.sent, [{ people: [{ resume: 'first' }] }])
})

// A contact form like Locust Grove's: what is on their mind, then who they
// are, then where they live.
let contact: Door = {
  doc: { title: 'Contact us' },
  form: {},
  open: true,
  questions: [
    ask('mind', 'lines', 'What’s on your mind?', { required: true }),
    ask('first', 'line', 'First name', { order: 1 }),
    ask('last', 'line', 'Last name', { order: 2 }),
    ask('email', 'email', 'Email', { order: 3 }),
    ask('phone', 'phone', 'Phone number', { order: 4, beside: true }),
    ask('city', 'line', 'Town', { order: 5, fills: 'household.city' }),
    ask('state', 'line', 'State', { order: 6 }),
    ask('zip', 'line', 'ZIP code', { order: 7 }),
    ask('nick', 'line', 'Last name', { order: 8, beside: false }),
  ],
}

test('a name’s parts and a town, state and ZIP share a line; beside says otherwise', async () => {
  await using p = await page(contact)
  let rows = p.$$('.Form_Row').map((row) =>
    [...row.querySelectorAll('[name]')].map((el) => el.getAttribute('name'))
  )
  equal(rows, [['first', 'last'], ['email', 'phone'], [
    'city',
    'state',
    'zip',
  ]])
  equal(
    ['first', 'last', 'city', 'state', 'zip', 'nick'].map((n) =>
      p.$(`[name="${n}"]`).getAttribute('autocomplete')
    ),
    [
      'given-name',
      'family-name',
      'address-level2',
      'address-level1',
      'postal-code',
      'family-name',
    ],
  )
  equal(p.$('[name="mind"]').tagName, 'TEXTAREA')
})
