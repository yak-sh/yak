import type { Bundle } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { browserDrafts, type Store } from './browser.ts'
import type { Stash } from './mod.ts'

let stash = (): Stash => {
  let values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    },
  }
}
let offline = {
  me: () => Promise.resolve({ person: null }),
  apply: () => new Promise<{ bundles: never[] }>(() => {}),
  subscribe: () => () => {},
}

test('a page without a store recovers guest drafts until sent', async () => {
  let storage = stash()
  let page = () => browserDrafts(null, 'feedback', { stash: storage })
  let first = page()
  first.type('new', 'Please keep this.')
  first.close()
  let next = page()
  equal(next.text('new'), 'Please keep this.')
  equal(await next.spend('new'), true)
  next.close()
  equal(storage.length, 0)
})

test('a reply attachment can be spent with an empty message', async () => {
  let storage = stash()
  let page = browserDrafts(null, 'feedback', { stash: storage })
  page.type('quote', 'Lunch?')
  equal(await page.spend('message', [], { with: ['quote'] }), true)
  equal(page.text('quote'), '')
  page.close()
  equal(storage.length, 0)
})

let keep = (
  storage: Stash,
  by: string,
  text: string,
  scope = 'book-studio',
) => {
  let desk = browserDrafts(offline, scope, { by, stash: storage })
  desk.type('book:one:markdown', text)
  desk.close()
}

test('pending guest input survives sign-in, including text already pending as the person', () => {
  let storage = stash()
  keep(storage, 'guest', 'A guest paragraph.')
  keep(storage, 'person', 'A person paragraph.')
  let desk = browserDrafts(offline, 'book-studio', {
    by: 'person',
    recover: ['guest'],
    stash: storage,
  })
  try {
    let text = desk.text('book:one:markdown')
    ok(text.includes('A guest paragraph.'))
    ok(text.includes('A person paragraph.'))
    equal(
      storage.getItem('yaks:drafts:book-studio|guest:draft:book:one:markdown'),
      null,
    )
    ok(
      storage.getItem('yaks:drafts:book-studio|person:draft:book:one:markdown'),
    )
  } finally {
    desk.close()
  }
})

test('recovery never borrows another app or a previous signed-in person', () => {
  let storage = stash()
  keep(storage, 'guest', 'Private in another app.', 'other-app')
  keep(storage, 'former-person', 'Private to that person.')
  let desk = browserDrafts(offline, 'book-studio', {
    by: 'person',
    recover: ['guest'],
    stash: storage,
  })
  try {
    equal(desk.text('book:one:markdown'), '')
  } finally {
    desk.close()
  }
  equal(storage.length, 2)
})

test('a failed recovery write retains the guest copy', () => {
  let storage = stash(), reports: unknown[] = []
  keep(storage, 'guest', 'Do not lose these words.')
  let broken = {
    ...storage,
    get length() {
      return storage.length
    },
    setItem: () => {
      throw new Error('Storage full')
    },
  }
  let desk = browserDrafts(offline, 'book-studio', {
    by: 'person',
    recover: ['guest'],
    stash: broken,
    report: (error) => reports.push(error),
  })
  try {
    ok(reports.length)
    ok(
      storage.getItem('yaks:drafts:book-studio|guest:draft:book:one:markdown')
        ?.includes('Do not lose these words.'),
    )
  } finally {
    desk.close()
  }
})

test('reloaded empty edits are present drafts rather than absent fields', () => {
  let storage = stash()
  storage.setItem(
    'yaks:drafts:book-studio|person:draft:book:one:markdown',
    JSON.stringify({
      text: '',
      over: 'Removed paragraph.',
      rev: 1,
    }),
  )
  let desk = browserDrafts(offline, 'book-studio', {
    by: 'person',
    stash: storage,
  })
  try {
    equal(desk.has('book:two:markdown'), false)
    equal(desk.has('book:one:markdown'), true)
    equal(desk.text('book:one:markdown'), '')
  } finally {
    desk.close()
  }
})

test('private drafts move off disk after recovery and keep pending edits in the tab', async () => {
  let disk = stash()
  let place = 'private-input'
  let opts = { by: 'person', stash: disk, volatile: (p: string) => p == place }
  let legacy = 'yaks:drafts:private-test|person:draft:' + place
  let original = JSON.stringify({ text: 'old input', over: '', rev: 0 })
  disk.setItem(legacy, original)
  let first = browserDrafts(offline, 'private-test', opts)
  equal(first.text(place), 'old input')
  first.type(place, 'continued input')
  equal(disk.getItem(legacy), original)
  first.close()
  let restored = Promise.withResolvers<void>()
  let reopened = browserDrafts(
    {
      ...offline,
      apply: (bundles) => {
        restored.resolve()
        return Promise.resolve({
          bundles: bundles.map((b) => ({
            ...b,
            draft: { ...(b.draft as object), rev: 1 },
          })),
        })
      },
    },
    'private-test',
    opts,
  )
  equal(reopened.text(place), 'continued input')
  await restored.promise
  // The send's receipt clears its recovery copy once the desk takes it.
  await reopened.spend('unchanged')
  equal(disk.getItem(legacy), null)
  reopened.close()
})

test('failed target copy keeps Alice input private while fresh guest input can pass to Bob', () => {
  let storage = stash(), reports: unknown[] = []
  keep(storage, 'guest', 'Alice guest paragraph.')
  keep(storage, 'alice', 'Alice earlier paragraph.')
  let blocked = {
    ...storage,
    get length() {
      return storage.length
    },
    setItem: (key: string, value: string) => {
      if (key.startsWith('yaks:drafts:book-studio|alice:')) {
        throw new Error('Target write unavailable')
      }
      storage.setItem(key, value)
    },
  }
  let alice = browserDrafts(offline, 'book-studio', {
    by: 'alice',
    recover: ['guest'],
    stash: blocked,
    report: (error) => reports.push(error),
  })
  try {
    ok(alice.text('book:one:markdown').includes('Alice earlier paragraph.'))
    ok(reports.length)
  } finally {
    alice.close()
  }
  let guest = browserDrafts(offline, 'book-studio', {
    by: 'guest',
    stash: storage,
  })
  try {
    equal(guest.has('book:one:markdown'), false)
    guest.type('book:one:markdown', 'Bob fresh paragraph.')
  } finally {
    guest.close()
  }
  let bob = browserDrafts(offline, 'book-studio', {
    by: 'bob',
    recover: ['guest'],
    stash: storage,
  })
  try {
    equal(bob.text('book:one:markdown'), 'Bob fresh paragraph.')
  } finally {
    bob.close()
  }
  let again = browserDrafts(offline, 'book-studio', {
    by: 'alice',
    recover: ['later-guest-instrument'],
    stash: storage,
  })
  try {
    let text = again.text('book:one:markdown')
    ok(text.includes('Alice guest paragraph.'))
    ok(text.includes('Alice earlier paragraph.'))
    equal(text.includes('Bob'), false)
  } finally {
    again.close()
  }
})

test('guest handoff preserves an empty edit through another customer using the same field', () => {
  let storage = stash()
  storage.setItem(
    'yaks:drafts:book-studio|guest:draft:book:one:markdown',
    JSON.stringify({
      text: '',
      over: 'Alice removed this paragraph.',
      rev: 1,
    }),
  )
  keep(storage, 'alice', 'Alice removed this paragraph.')
  let alice = browserDrafts(offline, 'book-studio', {
    by: 'alice',
    recover: ['guest'],
    stash: storage,
  })
  equal(alice.has('book:one:markdown'), true)
  equal(alice.text('book:one:markdown'), '')
  alice.close()
  keep(storage, 'guest', 'Bob fresh input.')
  let bob = browserDrafts(offline, 'book-studio', {
    by: 'bob',
    recover: ['guest'],
    stash: storage,
  })
  equal(bob.text('book:one:markdown'), 'Bob fresh input.')
  bob.close()
  let again = browserDrafts(offline, 'book-studio', {
    by: 'alice',
    recover: ['later-guest-instrument'],
    stash: storage,
  })
  try {
    equal(again.has('book:one:markdown'), true)
    equal(again.text('book:one:markdown'), '')
  } finally {
    again.close()
  }
})

test('follow hears the places holding text, typed here or heard from another device', () => {
  let hear: (rows: never[]) => void = () => {}
  let desk = browserDrafts(
    {
      ...offline,
      subscribe: (_query, fn) => {
        hear = fn as typeof hear
        return () => {}
      },
    },
    'copy',
    { by: 'jo', stash: false },
  )
  let heard: string[] = []
  let stop = desk.follow(() => heard.push(desk.places().join(',')))
  desk.type('copy:hero.title', 'Hello')
  hear([{
    entity: { eid: 'd' },
    draft: { by: 'jo', place: 'copy:hero.lede', text: 'Hi', rev: 1 },
  }] as never[])
  desk.type('copy:hero.title', '')
  stop()
  desk.type('copy:hero.title', 'Again')
  equal(heard, [
    '',
    'copy:hero.title',
    'copy:hero.title,copy:hero.lede',
    'copy:hero.lede',
  ])
  desk.close()
})

test('a visitor nobody knows types, keeps it across a reload, and spends only what it became', async () => {
  let storage = stash()
  let sent: unknown[][] = []
  let stranger: Store = {
    me: () => Promise.resolve({ person: null }),
    apply: (bundles) => {
      sent.push(bundles)
      return Promise.resolve({ bundles })
    },
    subscribe: () => () => {},
  }
  let first = browserDrafts(stranger, 'guestbook', { stash: storage })
  await first.ready
  first.type('sign', 'Hello from the party')
  equal(first.text('sign'), 'Hello from the party')
  first.close()
  let again = browserDrafts(stranger, 'guestbook', { stash: storage })
  await again.ready
  try {
    equal(again.text('sign'), 'Hello from the party')
    let note = { entity: { eid: '$note' }, note: { message: 'Hello' } }
    equal(await again.spend('sign', [note]), true)
    equal(sent, [[note]])
    equal(again.text('sign'), '')
  } finally {
    again.close()
  }
})

// A page whose store has not yet said who is typing.
let unknown = (storage: Stash) => {
  let who = Promise.withResolvers<{ person: string | null }>()
  let hear: (rows: Bundle[]) => void = () => {}
  let desk = browserDrafts(
    {
      ...offline,
      me: () => who.promise,
      apply: (bundles) => Promise.resolve({ bundles }),
      subscribe: (_query, fn) => {
        hear = fn
        return () => {}
      },
    },
    'book-studio',
    { stash: storage },
  )
  return { desk, who, hear: (rows: Bundle[]) => hear(rows) }
}

test('a form typed in before it is known who is typing joins their saved draft', async () => {
  let storage = stash(), place = 'book:one:markdown'
  keep(storage, 'jo', '{"day":"Monday"}')
  let { desk, who, hear } = unknown(storage)
  try {
    let drawn: string[] = []
    desk.follow(() => drawn.push(desk.text(place)))
    desk.type(place, '{"name":"A"}')
    desk.type(place, '{"name":"Al"}')
    equal(desk.places(), [place])
    who.resolve({ person: 'jo' })
    await desk.ready
    hear([{
      entity: { eid: 'd' },
      draft: { by: 'jo', place, text: '{"room":"Hall"}', rev: 1 },
    }])
    equal(drawn.slice(0, 4), [
      '',
      '{"name":"A"}',
      '{"name":"Al"}',
      '{"day":"Monday","name":"Al"}',
    ])
    equal(JSON.parse(desk.text(place)), {
      day: 'Monday',
      name: 'Al',
      room: 'Hall',
    })
  } finally {
    desk.close()
  }
})

test('text typed after an early send is kept', async () => {
  let { desk, who } = unknown(stash())
  try {
    desk.type('note', 'Hello.')
    let sent = desk.spend('note')
    desk.type('note', 'Hello. One more thing')
    who.resolve({ person: null })
    equal(await sent, true)
    equal(desk.text('note'), ' One more thing')
  } finally {
    desk.close()
  }
})
