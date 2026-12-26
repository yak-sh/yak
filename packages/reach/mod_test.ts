// Two graphs in memory as the members of one composition: a read spans them
// as one bundle per eid, and a write lands each component where its word lives.
import { whole } from '@yaks/query'
import { test, until } from '@yaks/testing'
import { subscriptions } from '@yaks/api'
import { assertEquals, assertRejects } from '@std/assert'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type PropSchema, type VocabDoc } from '@yaks/vocab'
import { borrowed, type Frame, type Member, reach } from './mod.ts'
import { eidFilter, mayHold } from './filter.ts'

let text = { type: 'string' }
let core: VocabDoc = {
  $defs: { doc: { component: true, properties: { title: text } } },
}
let member = (at: string, own: VocabDoc): Member => {
  let vocab = loadVocab([core, own])
  let g = graph({ storage: ram(vocab), vocab })
  g.install()
  let subs = subscriptions(g)
  return {
    at,
    read: async (line) => await g.read(whole(line)),
    apply: (bundles, check) => g.apply(bundles, { check }) as Promise<Bundle[]>,
    vocab: () => Promise.resolve(own),
    watch: (line, sink) => {
      let to = (frame: Frame) => void sink(frame)
      void subs.open(to, 'w', line)
      return () => void subs.drop(to)
    },
  }
}

let setup = async () => {
  let books = member('me/books', {
    $defs: {
      book: { component: true, properties: { pages: { type: 'number' } } },
    },
  })
  let loans = member('me/loans', {
    $defs: { loan: { component: true, properties: { to: text } } },
  })
  let fan = reach({ core: loadVocab([core]) })
  let both = [books, loans]
  await fan.written(both, undefined, [
    { entity: { eid: 'dune' }, book: { pages: 412 }, loan: { to: 'Ann' } },
    { entity: { eid: 'emma' }, book: { pages: 300 } },
  ])
  return { fan, both, books, loans }
}

let eids = (out: unknown) => (out as Bundle[]).map((b) => b.entity.eid)

test('a request and its call can refer to each other in a replayable write', async () => {
  let ref = { type: 'string', ref: 'entity' }
  let quotes = member('me/quotes', {
    $defs: {
      quote_request: { component: true, properties: { call: ref } },
      quote_call: {
        component: true,
        properties: { source: ref, args: { type: 'object' } },
      },
    },
  })
  let fan = reach({ core: loadVocab([core]) })
  let input = [
    { entity: { eid: '$req' }, quote_request: { call: '$call' } },
    {
      entity: { eid: '$call' },
      quote_call: { source: '$req', args: { request: '$req' } },
    },
  ]
  let write = (check = false) =>
    fan.written([quotes], quotes, input, { check, key: 'quote' })
  let { aliases } = await write(true)
  assertEquals(await quotes.read('.quote_request'), [])
  assertEquals((await write()).aliases, aliases)
  assertEquals((await write()).aliases, aliases)
  let [request] = await quotes.read('.quote_request') as Bundle[]
  let [call] = await quotes.read('.quote_call') as Bundle[]
  assertEquals([request.entity.eid, call.entity.eid], [
    aliases.$req,
    aliases.$call,
  ])
  assertEquals(request.quote_request, { call: aliases.$call })
  assertEquals(call.quote_call, {
    source: aliases.$req,
    args: { request: aliases.$req },
  })
})

test('a read spans members as one bundle per eid', async () => {
  let { fan, both } = await setup()
  let [dune] = await fan.read(both, '.book&.loan.to=Ann') as Bundle[]
  assertEquals(dune.book, { pages: 412 })
  assertEquals(dune.loan, { to: 'Ann' })
  assertEquals(dune._stores, { book: 'me/books', loan: 'me/loans' })
  assertEquals(eids(await fan.read(both, '.book&?loan')).sort(), [
    'dune',
    'emma',
  ])
  assertEquals(await fan.read(both, '.book&.count'), { count: 2 })
  assertEquals(
    eids(await fan.read(both, '.book&.order=-book.pages&.limit=1')),
    [
      'dune',
    ],
  )
})

// The composition answers what one member answers: the kind the word the
// filter required says, whichever clause is typed first, and every component,
// wherever it lives, at `*`.
test('a composed row is the kind its required word says, and every component at *', async () => {
  // Members that call each row by its kind, as a store's answer does.
  let kinded = (
    at: string,
    word: string,
    props: Record<string, PropSchema>,
  ) => {
    let own: VocabDoc = {
      $defs: { [word]: { component: true, kind: true, properties: props } },
    }
    let vocab = loadVocab([core, own])
    let one = member(at, own)
    return {
      ...one,
      read: async (line: string) => {
        let out = await one.read(line)
        return Array.isArray(out)
          ? out.map((b: Bundle) => ({ ...b, kind: vocab.kindOf(b) }))
          : out
      },
    } as Member
  }
  let both = [
    kinded('me/books', 'book', { pages: { type: 'number' } }),
    kinded('me/loans', 'loan', { to: text }),
  ]
  let fan = reach({ core: loadVocab([core]) })
  await fan.written(both, undefined, [
    { entity: { eid: 'dune' }, book: { pages: 412 }, loan: { to: 'Ann' } },
  ])
  let rows = async (line: string) => await fan.read(both, line) as Bundle[]
  let kinds = async (line: string) => (await rows(line)).map((b) => b.kind)
  assertEquals(await kinds('.book&?loan'), ['book'])
  assertEquals(await kinds('?loan&.book'), ['book'])
  assertEquals(await kinds('.loan&?book'), ['loan'])
  let [dune] = await rows('.entity.eid=dune&*')
  assertEquals([dune.book, dune.loan], [{ pages: 412 }, { to: 'Ann' }])
})

test('grouped alternatives route borrowed paths, not quoted values', () => {
  let uses = { book: 'books', loan: 'loans' }
  assertEquals(borrowed('(.book|.loan.to=".book")&.limit=2', uses), [
    'book',
    'loan',
  ])
  assertEquals(borrowed('(.doc.title=".book|.loan"|.entity)', uses), [])
  assertEquals(borrowed('.book.author->ada', uses), ['book'])
  assertEquals(borrowed('(.doc|.book.author->ada)', uses), ['book'])
})

test('alternatives select across homes before counting, ordering or paging', async () => {
  let { fan, both, loans } = await setup()
  await loans.apply([{ entity: { eid: 'late' }, loan: { to: 'Ann' } }], false)
  let query = '(.book|.loan.to=Ann)'
  assertEquals(eids(await fan.read(both, query)), ['dune', 'emma', 'late'])
  assertEquals(eids(await fan.read(both, `${query}&.limit=1`)), ['dune'])
  assertEquals(eids(await fan.read(both, `${query}&.after=dune&.limit=1`)), [
    'emma',
  ])
  assertEquals(await fan.read(both, `${query}&.limit=1&.count`), { count: 3 })
  assertEquals(
    eids(await fan.read(both, `${query}&.order[last]=book.pages&.limit=1`)),
    [
      'emma',
    ],
  )
  assertEquals(
    eids(await fan.read(both, '.book&(.loan.to=Ann|.book.pages=300)')),
    [
      'dune',
      'emma',
    ],
  )
  assertEquals(
    eids(await fan.read(both, '(.book&.loan.to=Ann)|.loan.to=Bob')),
    [
      'dune',
    ],
  )
})

test('an ordered window reads whole only the rows it keeps', async () => {
  let { fan, books, loans } = await setup()
  let all = Array.from(
    { length: 20 },
    (_, i) => `b${String(i).padStart(2, '0')}`,
  )
  await books.apply(
    all.map((eid, i) => ({
      entity: { eid },
      book: { pages: 1000 + (i >> 1) },
      doc: { title: `Book ${i}` },
    })),
    false,
  )
  // The order can be by a word only the other member holds.
  await loans.apply(
    all.map((eid, i) => ({
      entity: { eid },
      loan: { to: `r${String(99 - i)}` },
    })),
    false,
  )
  let whole = 0
  let told = (m: Member): Member => ({
    ...m,
    read: async (line, ...rest) => {
      let out = await m.read(line, ...rest)
      if (!line.includes('.fields=')) whole += (out as Bundle[]).length
      return out
    },
  })
  let both = [told(books), told(loans)]
  for (
    let line of [
      '.book&.order=-book.pages',
      '.book&.order=book.pages',
      '.book&.order=loan.to',
      '.book&?loan&.order=-loan.to&*',
      '.book&.order=-book.pages&.fields=doc.title',
      '(.book.pages>1002|.loan.to=Ann)&.order=-book.pages',
      '.book&!doc&.order=-book.pages',
    ]
  ) {
    let every = await fan.read(both, line) as Bundle[]
    let first = await fan.read(both, `${line}&.limit=3`)
    assertEquals(first, every.slice(0, 3), line)
    // Each page after a cursor continues the one sequence, ties included.
    let cursor = every[Math.min(1, every.length - 1)].entity.eid
    whole = 0
    let next = await fan.read(both, `${line}&.after=${cursor}&.limit=3`)
    assertEquals(next, every.slice(2, 5), line)
    if (every.length > 5) {
      assertEquals(whole <= 8, true, `${line} read ${whole} whole rows`)
    }
  }
})

test('an exclusion narrows what the other parts select, in every member, and is never asked alone', async () => {
  let { fan, books, loans } = await setup()
  await books.apply([
    { entity: { eid: 'ivan' }, book: { pages: 7 }, doc: { title: 'x' } },
    { entity: { eid: 'kim' }, book: { pages: 8 } },
  ], false)
  // `kim` is titled in the member that keeps no book of it.
  await loans.apply([{ entity: { eid: 'kim' }, doc: { title: 'k' } }], false)
  let asked: string[] = []
  let told = (m: Member): Member => ({
    ...m,
    read: (line, ...rest) => (asked.push(line), m.read(line, ...rest)),
    watch: (line, sink) => (asked.push(line), m.watch!(line, sink)),
  })
  let both = [told(books), told(loans)]
  let cases: [string, string[]][] = [
    ['.book&!doc', ['dune', 'emma']],
    ['.book&!loan', ['emma', 'ivan', 'kim']],
    ['.book&.loan.to!=Ann', ['emma', 'ivan', 'kim']],
    ['(.book|.loan)&!doc', ['dune', 'emma']],
    ['(.book.pages=300|.book.pages=8|.loan)&!doc&.limit=9&*', ['dune', 'emma']],
    ['((.book&!loan)|.loan.to=Ann)&!doc', ['dune', 'emma']],
  ]
  let alone = (line: string) =>
    /^(!\w+|\.loan\.to!=\w+)(&\.fields=.*)?$/.test(line)
  for (let [line, want] of cases) {
    asked = []
    assertEquals(eids(await fan.read(both, line)).sort(), want, line)
    let watch = watching(fan, both, line)
    await until(() => watch.now().length == want.length)
    watch.stop()
    assertEquals(asked.filter(alone), [], line)
  }
  assertEquals(await fan.read(both, '.book&!doc&.count'), { count: 2 })
  await assertRejects(
    () => fan.read(both, '.book&!blocker'),
    Error,
    'no component called blocker',
  )
})

test('.refs= finds what points at an entity from every member', async () => {
  let ref = { type: 'string', ref: 'entity' }
  let jobs = member('me/jobs', {
    $defs: { job: { component: true, properties: { parent: ref } } },
  })
  let notes = member('me/notes', {
    $defs: { note: { component: true, properties: { about: ref } } },
  })
  let fan = reach({ core: loadVocab([core]) })
  let both = [jobs, notes]
  for (let m of both) {
    await m.apply(
      ['goal', 'other'].map((eid) => ({
        entity: { eid },
        doc: { title: eid },
      })),
      false,
    )
  }
  await jobs.apply([
    { entity: { eid: 'child' }, job: { parent: 'goal' } },
    { entity: { eid: 'pair' }, job: { parent: 'other' } },
    { entity: { eid: 'split' }, job: {} },
    { entity: { eid: 'stray' }, job: { parent: 'other' } },
  ], false)
  // `split` and `pair` are jobs in one member whose reference to the goal is
  // kept in the other.
  await notes.apply(
    ['said', 'split', 'pair'].map((eid) => ({
      entity: { eid },
      note: { about: 'goal' },
    })),
    false,
  )
  let cases: [string, string[]][] = [
    ['.refs=goal', ['child', 'pair', 'said', 'split']],
    ['refs=goal', ['child', 'pair', 'said', 'split']],
    ['.job&.refs=goal', ['child', 'pair', 'split']],
    ['.job.parent=other&.refs=goal', ['pair']],
    ['.refs=goal&!note', ['child']],
    ['.refs=goal&?job', ['child', 'pair', 'said', 'split']],
    ['.refs=goal&.refs=other', ['pair']],
    ['.refs=goal|.refs=other', ['child', 'pair', 'said', 'split', 'stray']],
    ['(.job|.note)&.refs=goal', ['child', 'pair', 'said', 'split']],
    ['(.job&.refs=goal)|.job.parent=other', [
      'child',
      'pair',
      'split',
      'stray',
    ]],
    ['.refs=goal&.fields=entity.eid', ['child', 'pair', 'said', 'split']],
    ['.job&.refs=child', []],
    ['(.job|.note)&.refs=child', []],
  ]
  for (let [line, want] of cases) {
    assertEquals(eids(await fan.read(both, line)).sort(), want, line)
  }
  assertEquals(await fan.read(both, '.refs=goal&.count'), { count: 4 })
  assertEquals(await fan.read(both, '.job&.refs=goal&.count'), { count: 3 })
  await assertRejects(
    () => fan.read(both, '.blocker&.refs=goal'),
    Error,
    'no component called blocker',
  )
  // A reference made in one member moves a watch of the other's word.
  let watch = watching(fan, both, '.job&.refs=goal')
  try {
    await until(() => watch.now().length == 3)
    await notes.apply([
      { entity: { eid: 'stray' }, note: { about: 'goal' } },
    ], false)
    await until(() => watch.now().length == 4)
    assertEquals(watch.now().sort(), ['child', 'pair', 'split', 'stray'])
  } finally {
    watch.stop()
  }
})

test('a watch hears an exclusion come and go in another member', async () => {
  let { fan, both, loans } = await setup()
  let watch = watching(fan, both, '.book&!doc')
  try {
    await until(() => watch.now().length == 2)
    await loans.apply([{ entity: { eid: 'dune' }, doc: { title: 'D' } }], false)
    await until(() => watch.now().length == 1)
    assertEquals(watch.now(), ['emma'])
  } finally {
    watch.stop()
  }
})

test('one member answers alone, and a write lands each word in its member', async () => {
  let { fan, books, loans } = await setup()
  assertEquals(eids(await fan.read([books], '.book')).sort(), ['dune', 'emma'])
  assertEquals(eids(await fan.read([loans], '.loan')), ['dune'])
  assertEquals(eids(await books.read('.loan')), [])
})

test('an app with local words writes only its own store and survives a sibling delete', async () => {
  let person = { component: true as const, properties: { name: text } }
  let family = member('me/ancestry', { $defs: { person } })
  let history = member('me/history', { local: true, $defs: { person } })
  let fan = reach({ core: loadVocab([core]) })
  let both = [family, history]
  let record = { entity: { eid: 'someone' }, person: { name: 'Family' } }
  await fan.written(both, family, [record])
  await fan.written(both, history, [{ ...record, person: { name: 'History' } }])
  assertEquals((await family.read('.person') as Bundle[])[0].person, {
    name: 'Family',
  })
  await fan.written(both, family, [{ entity: record.entity, $delete: true }])
  assertEquals(eids(await family.read('.person')), [])
  assertEquals((await history.read('.person') as Bundle[])[0].person, {
    name: 'History',
  })
})

test('a refusal in one member leaves every member unwritten', async () => {
  let { fan, books, loans } = await setup()
  let refusing: Member = {
    ...loans,
    apply: () => Promise.reject(new Error('no')),
  }
  await assertRejects(() =>
    fan.written([books, refusing], undefined, [{
      entity: { eid: 'wild' },
      book: { pages: 1 },
      loan: { to: 'Bo' },
    }])
  )
  assertEquals(eids(await books.read('.entity.eid=wild')), [])
})

test('a remote member says where each piece lives, and whose number the row is', async () => {
  let { fan, books, loans } = await setup()
  await fan.written([books, loans], undefined, [
    { entity: { eid: 'kim' }, loan: { to: 'Bo' } },
  ])
  let far: Member = { ...loans, at: 'yaks.app', remote: true }
  let homes = async (members: Member[]) =>
    Object.fromEntries(
      (await fan.read(members, '.loan&?book') as Bundle[]).map((
        b,
      ) => [b.entity.eid, b._stores]),
    )
  assertEquals(await homes([books, far]), {
    dune: { book: 'me/books', loan: 'yaks.app' },
    kim: { loan: 'yaks.app', entity: 'yaks.app' },
  })
  // yaks.app answering across its own stores says where within it.
  let stores: Member = {
    ...far,
    read: async (line, o) => {
      let out = await far.read(line, o)
      return Array.isArray(out)
        ? out.map((b) => ({ ...b, _stores: { loan: 'nora/lending' } }))
        : out
    },
  }
  assertEquals(await homes([books, stores]), {
    dune: { book: 'me/books', loan: 'yaks.app/nora/lending' },
    kim: { loan: 'yaks.app/nora/lending', entity: 'yaks.app' },
  })
  assertEquals((await homes([books, loans])).kim, undefined)
})

// Where each part of one bundle goes, as `at: components`, aimed at `named`.
let parts = async (members: Member[], named: Member | undefined, b: Bundle) =>
  Object.fromEntries(
    (await reach({ core: loadVocab([core]) }).routed(members, named, [b]))
      .parts.map((p) => [p.member.at, Object.keys(p.entities[0]).slice(1)]),
  )

test('a core word is nobody’s, and a write aimed at a member stays in its space', async () => {
  // `town` held `doc` as its own before the core said it, and declares `loan`.
  let town: Member = {
    ...member('town/hall', {}),
    space: 'town',
    vocab: () =>
      Promise.resolve({
        $defs: {
          doc: core.$defs!.doc,
          loan: { component: true, properties: { to: text } },
        },
      }),
  }
  let grove: Member = {
    ...member('grove/church', {
      $defs: { sermon: { component: true, properties: { text } } },
    }),
    space: 'grove',
  }
  let at = (named: Member | undefined, comps: Record<string, unknown>) =>
    parts([town, grove], named, { entity: { eid: 'e' }, ...comps } as Bundle)
  assertEquals(await at(grove, { doc: {} }), { 'grove/church': ['doc'] })
  assertEquals(await at(undefined, { doc: {}, sermon: {} }), {
    'grove/church': ['sermon', 'doc'],
  })
  assertEquals(await at(grove, { loan: {} }), { 'grove/church': ['loan'] })
  assertEquals(await at(undefined, { loan: {} }), { 'town/hall': ['loan'] })
})

test('a refusal names the $app a caller should send', async () => {
  // Two spaces each have a `recipes` app, and spell `recipe.serves` apart.
  let recipes = (space: string, serves: PropSchema): Member => ({
    ...member(`${space}/recipes`, {
      $defs: { recipe: { component: true, properties: { serves } } },
    }),
    name: 'recipes',
    space,
  })
  let both = [recipes('jeff', { type: 'number' }), recipes('mom', text)]
  let refused = (b: Record<string, unknown>) =>
    assertRejects(
      () => parts(both, undefined, { entity: { eid: 'e' }, ...b } as Bundle),
      Error,
    ).then((e) => e.message)
  assertEquals(
    await refused({ recipe: { serves: 4 } }),
    'recipe has different declarations across spaces; name an app ' +
      'on the bundle, as "$app": "jeff/recipes" — jeff/recipes, mom/recipes',
  )
  assertEquals(
    await refused({ doc: { title: 'Soup' } }),
    'which app should doc go in? name it on the bundle, as "$app": ' +
      '"jeff/recipes" — jeff/recipes, mom/recipes',
  )
})

// A watch's frames, and the eids its latest answer holds.
let watching = (fan: ReturnType<typeof reach>, ms: Member[], line: string) => {
  let frames: Frame[] = []
  let stop = fan.watch(ms, line, (f) => frames.push(f))
  let now = () => eids(frames.at(-1)?.bundles ?? []).sort()
  return { frames, stop, now }
}

test('a watch across members answers as the read does, and again when any member moves', async () => {
  let { fan, both } = await setup()
  let lent = watching(fan, both, '.book&.loan.to=Ann')
  await until(() => lent.now().length == 1)
  assertEquals(lent.frames.at(-1)?.bundles?.[0]._stores, {
    book: 'me/books',
    loan: 'me/loans',
  })
  await fan.written(both, undefined, [{
    entity: { eid: 'emma' },
    loan: { to: 'Ann' },
  }])
  await until(() => lent.now().length == 2)
  assertEquals(lent.now(), ['dune', 'emma'])
  // A move in the member keeping the other word is news too.
  await fan.written(both, undefined, [{
    entity: { eid: 'dune' },
    book: { pages: 9 },
  }])
  await until(() =>
    (lent.frames.at(-1)?.bundles?.[0].book as { pages?: number })?.pages == 9
  )
  let sent = lent.frames.length
  lent.stop()
  await fan.written(both, undefined, [{
    entity: { eid: 'emma' },
    loan: { to: 'Bo' },
  }])
  await new Promise((r) => setTimeout(r, 20))
  assertEquals(lent.frames.length, sent)
  let counted = watching(fan, both, '.book&.count')
  await until(() => counted.frames.at(-1)?.count == 2)
  counted.stop()
})

test('a watch on alternatives follows changes in a borrowed home', async () => {
  let { fan, both, loans } = await setup()
  let watch = watching(fan, both, '(.book|.loan.to=Ann)')
  try {
    await until(() => watch.now().length == 2)
    await loans.apply([{ entity: { eid: 'late' }, loan: { to: 'Ann' } }], false)
    await until(() => watch.now().length == 3)
    assertEquals(watch.now(), ['dune', 'emma', 'late'])
  } finally {
    watch.stop()
  }
})

test('a watch of one member is its own, and a line every member refuses is refused', async () => {
  let { fan, books, loans } = await setup()
  let own = watching(fan, [books], '.book')
  await until(() => own.now().length == 2)
  await books.apply([{ entity: { eid: 'emma' }, book: null }], false)
  await until(() => own.frames.at(-1)?.gone?.includes('emma'))
  own.stop()
  let no = (m: Member): Member => ({
    ...m,
    read: () => Promise.reject(new Error('no')),
  })
  let none = watching(fan, [no(books), no(loans)], '.book')
  await until(() => none.frames.length)
  assertEquals('refused' in none.frames[0], true)
  none.stop()
})

test('a word no member declares is refused once, and no member is asked it', async () => {
  let { fan, books, loans } = await setup()
  let asked: string[] = []
  let told = (m: Member): Member => ({
    ...m,
    read: (line, ...rest) => (asked.push(line), m.read(line, ...rest)),
    watch: (line, sink) => (asked.push(line), m.watch!(line, sink)),
  })
  let both = [told(books), told(loans)]
  for (let line of ['.blocker.space=grove', '(.blocker|.book)']) {
    await assertRejects(
      () => fan.read(both, line),
      Error,
      'no component called blocker',
    )
    let watch = watching(fan, both, line)
    await until(() => watch.frames.length)
    assertEquals(
      String(watch.frames[0].refused).includes('called blocker'),
      true,
    )
    watch.stop()
  }
  assertEquals(asked, [])
  // A core word is asked of everyone.
  assertEquals(eids(await fan.read(both, '.doc')), [])
  assertEquals(asked.length, 2)
})

test('a watch says each member revision under its address, and a read again says what its news had said', async () => {
  let { fan, both, books } = await setup()
  let own = watching(fan, [books], '.book')
  await until(() => own.frames.length == 1)
  let [first] = own.frames
  assertEquals(Object.keys(first.revision as object), ['me/books'])
  await books.apply([{ entity: { eid: 'emma' }, book: { pages: 1 } }], false)
  await until(() => own.frames.length == 2)
  assertEquals(own.frames[1].since, first.revision)
  own.stop()
  let lent = watching(fan, both, '.book&.loan.to=Ann')
  await until(() => lent.now().length == 1)
  await fan.written(both, undefined, [{
    entity: { eid: 'emma' },
    loan: { to: 'Ann' },
  }])
  await until(() => lent.now().length == 2)
  let last = lent.frames.at(-1)!.revision as Record<string, number>
  assertEquals(Object.keys(last).sort(), ['me/books', 'me/loans'])
  lent.stop()
})

test('a member refusal the words say stops the read fails it, and another leaves the member out', async () => {
  let { both: [books, loans] } = await setup()
  let full = new Error('page too big')
  let refusing = { ...loans, read: () => Promise.reject(full) }
  let fan = reach({ core: loadVocab([core]), stops: (e) => e === full })
  await assertRejects(() => fan.read([books, refusing], '.book&?loan'))
  let quiet = reach({ core: loadVocab([core]) })
  assertEquals(
    eids(await quiet.read([books, refusing], '.book&?loan')).sort(),
    ['dune', 'emma'],
  )
})

// A new entity's first name derives its eid (@yaks/alias), so the eid the
// composition gives `$r` is the one the member keeps the name on.
test('a new named entity keeps its name, and a query by it finds it', async () => {
  let { keyDoc, keyKeywords, keys } = await import('@yaks/key')
  let { aliasDoc, aliases, namedEid } = await import('@yaks/alias')
  let own: VocabDoc = {
    $defs: {
      book: { component: true, properties: { pages: { type: 'number' } } },
    },
  }
  let vocab = loadVocab([core, keyDoc, aliasDoc, own], [keyKeywords])
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [keys(vocab), aliases()],
  })
  g.install()
  let books: Member = {
    at: 'me/books',
    read: async (line) => await g.read(whole(line)),
    apply: (bundles, check) => g.apply(bundles, { check }) as Promise<Bundle[]>,
    vocab: () => Promise.resolve({ ...own, $defs: { ...own.$defs } }),
    watch: () => () => {},
  }
  let fan = reach({ core: loadVocab([core, keyDoc, aliasDoc], [keyKeywords]) })
  let out = await fan.written([books], books, [{
    entity: { eid: '$r' },
    alias: { name: 'book:dune' },
    book: { pages: 412 },
  }])
  assertEquals(out.aliases.$r, namedEid('book:dune'))
  let [found] = await g.read(whole('.alias.name=book:dune')) as Bundle[]
  assertEquals(found.entity.eid, namedEid('book:dune'))
  assertEquals(found.alias, { name: 'book:dune' })
  assertEquals(await g.read(whole('.key')), [])
})

test('a read by eid asks only the members it was last found in', async () => {
  let { fan, books, loans } = await setup()
  let asked: string[] = []
  let counted = (m: Member): Member => ({
    ...m,
    read: (line, opts) => (asked.push(m.at), m.read(line, opts)),
  })
  let idle = member('me/idle', { $defs: {} })
  let all = [counted(books), counted(loans), counted(idle)]
  await fan.composed(all, ['emma'])
  assertEquals(asked.sort(), ['me/books', 'me/idle', 'me/loans'])
  asked = []
  let [emma] = await fan.composed(all, ['emma'])
  assertEquals(emma.book, { pages: 300 })
  assertEquals(asked, ['me/books'])
  // A piece written through the composition is found where it landed.
  await fan.written(all, undefined, [
    { entity: { eid: 'emma' }, loan: { to: 'Bo' } },
  ])
  asked = []
  let [lent] = await fan.composed(all, ['emma'])
  assertEquals(lent.loan, { to: 'Bo' })
  assertEquals(asked.sort(), ['me/books', 'me/loans'])
})

// A member's filter (./filter.ts) says which eids it may hold: a read by eid
// leaves out the members whose filter says no, so an eid nobody holds asks
// nobody, and a member that cannot say is asked as before.
test('a read by eid asks only the members whose filter may hold it', async () => {
  let { fan, books, loans } = await setup()
  let asked: string[] = []
  let filtered = (m: Member, eids?: string[]): Member => ({
    ...m,
    read: (line, opts) => (asked.push(m.at), m.read(line, opts)),
    ...eids
      ? { holds: () => Promise.resolve((e) => mayHold(eidFilter(eids), e)) }
      : {},
  })
  let idle = member('me/idle', { $defs: {} })
  let all = [
    filtered(books, ['dune', 'emma']),
    filtered(loans, ['dune']),
    filtered(idle, []),
  ]
  let [emma] = await fan.composed(all, ['emma'])
  assertEquals([emma.book, asked], [{ pages: 300 }, ['me/books']])
  asked = []
  assertEquals(await fan.composed(all, ['gone']), [])
  assertEquals(asked, [])
  asked = []
  await fan.composed([...all.slice(0, 2), filtered(idle)], ['gone'])
  assertEquals(asked, ['me/idle'])
})

test('a read or a write of one member asks no other', async () => {
  let { fan, books, loans } = await setup()
  let asked: string[] = []
  let counted = (m: Member): Member => ({
    ...m,
    read: (line, opts) => (asked.push(m.at), m.read(line, opts)),
    apply: (bundles, check) => (asked.push(m.at), m.apply(bundles, check)),
  })
  let [mine, other] = [counted(books), counted(loans)]
  await fan.written([mine, other], mine, [
    { entity: { eid: 'ivanhoe' }, book: { pages: 500 } },
  ])
  await fan.read([mine, other], '.book')
  assertEquals([...new Set(asked)], ['me/books'])
})

test('a query naming eids is read from the members that hold them', async () => {
  let { fan, books, loans } = await setup()
  let asked: string[] = []
  let counted = (m: Member): Member => ({
    ...m,
    read: (line, opts) => (asked.push(m.at), m.read(line, opts)),
  })
  let idle = member('me/idle', { $defs: {} })
  let all = [counted(books), counted(loans), counted(idle)]
  let got = await fan.read(all, '.entity.eid=emma&.book') as Bundle[]
  assertEquals(got.map((b) => b.book), [{ pages: 300 }])
  asked = []
  let again = await fan.read(all, '.entity.eid=emma&.book') as Bundle[]
  assertEquals(again.map((b) => b.book), [{ pages: 300 }])
  assertEquals([...new Set(asked)], ['me/books'])
  assertEquals(await fan.read(all, '.entity.eid=wild&.book'), [])
  assertEquals(await fan.read(all, '.entity.eid=wild&.count'), { count: 0 })
})

test('an entity a write mints is read from the member it landed in', async () => {
  let { fan, books, loans } = await setup()
  let asked: string[] = []
  let counted = (m: Member): Member => ({
    ...m,
    read: (line, opts) => (asked.push(m.at), m.read(line, opts)),
  })
  let idle = member('me/idle', { $defs: {} })
  let all = [counted(books), counted(loans), counted(idle)]
  let { aliases } = await fan.written(all, undefined, [
    { entity: { eid: '$new' }, book: { pages: 9 } },
  ])
  asked = []
  let got = await fan.read(all, `.entity.eid=${aliases.$new}&.book`)
  assertEquals((got as Bundle[]).map((b) => b.book), [{ pages: 9 }])
  assertEquals([...new Set(asked)], ['me/books'])
  // An eid the caller named may already be held elsewhere: asked of all.
  await fan.written(all, undefined, [
    { entity: { eid: 'kim' }, book: { pages: 1 } },
  ])
  asked = []
  await fan.read(all, '.entity.eid=kim&.book')
  assertEquals([...new Set(asked)].sort(), ['me/books', 'me/idle', 'me/loans'])
})

test('a patch to rows no member holds goes whole to the store outside that does', async () => {
  let { fan, both } = await setup()
  let desk = member('me/desk', {})
  await desk.apply(
    [{ entity: { eid: 'chore' }, doc: { title: 'Sweep' } }],
    false,
  )
  let asked: string[][] = []
  let outside = (ids: string[]) => {
    asked.push(ids)
    return Promise.resolve(ids.includes('chore') ? desk : undefined)
  }
  let write = (b: Record<string, unknown>) =>
    fan.written(both, undefined, [b as Bundle], { outside })
  let out = await write({ entity: { eid: 'chore' }, doc: { title: 'Mop' } })
  assertEquals(out.where, 'me/desk')
  assertEquals(
    (await desk.read('.doc') as Bundle[]).map((b) => b.doc),
    [{ title: 'Mop' }],
  )
  assertEquals(eids(await fan.composed(both, ['chore'])), [])
  // A row a member holds, a member's own word and a new row stay the members'.
  assertEquals(
    (await write({ entity: { eid: 'dune' }, book: { pages: 1 } })).where,
    'me/books',
  )
  assertEquals(
    (await write({ entity: { eid: 'chore' }, loan: { to: 'Bo' } })).where,
    'me/loans',
  )
  await assertRejects(
    () => write({ entity: { eid: '$new' }, doc: { title: 'New' } }),
    Error,
    'which app should doc go in?',
  )
  assertEquals(asked, [['chore']])
  // One nobody holds is asked about as before.
  await assertRejects(
    () => write({ entity: { eid: 'nobody' }, doc: { title: 'Lost' } }),
    Error,
    'which app should doc go in?',
  )
})

test('a word two spaces spell differently stays two words, each naming its space', async () => {
  let kept = async (
    space: string,
    type: 'string' | 'number',
    body: unknown,
  ) => {
    let m = {
      ...member(`${space}/notes`, {
        $defs: { note: { component: true, properties: { body: { type } } } },
      }),
      name: 'notes',
      space,
    }
    await m.apply([{ entity: { eid: 'n' }, note: { body } } as Bundle], false)
    return m
  }
  let both = [
    await kept('jeff', 'string', 'lovely'),
    await kept('mom', 'number', 3),
  ]
  let fan = reach({ core: loadVocab([core]) })
  let rows = await fan.read(both, '.note') as (Bundle & { space?: string })[]
  assertEquals(rows.map((r) => r.space).sort(), ['jeff', 'mom'])
})
