// Whose word a component is, through the whole kernel (probe.ts `kernel`): an
// app's own, a package's, or one borrowed from another app.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  connector,
  kernel,
  num,
  seed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { minted } from './mcp-probe.ts'
import type { Hit } from '@yaks/graph/hit'
import { declarationOf, keepDeclaration } from './declaration.ts'
import { vocabFacets } from './vocab-load.ts'

let k = await kernel()

// A word an app declared itself, rows and all, then left to a package it
// names (as PrintBound's print_* words went to @yaks/print), which the two
// cases below write. That an emptied word the package lends is not dropped
// is vocab_test.ts's (`gone`).
let tender = connector(k, (await k.account()).cookie)
let tmuxFiles = (vocab: string, pkg?: string) =>
  tender.tool('app_files', {
    app: 'panes',
    files: [
      { path: 'vocab.json', content: vocab },
      ...pkg ? [{ path: 'package.json', content: pkg }] : [],
    ],
  })
await tender.tool('app_new', { blank: true, slug: 'panes', title: 'Panes' })
await tmuxFiles(vocabFile({ tmux: { pane: txt, old: txt } }))
await tender.tool('app_deploy', { app: 'panes' })
let firstPane = minted(
  await tender.tool('graph_apply', {
    app: 'panes',
    entities: [{ entity: { eid: '$p' }, tmux: { pane: '%1', old: 'kept' } }],
  }),
  '$p',
)
await tmuxFiles(
  vocabFile({}),
  JSON.stringify({ dependencies: { '@yaks/tmux': 'platform' } }),
)
let handed = await tender.tool('app_deploy', { app: 'panes' })

// The store's word grows by what the package says of it over the same rows,
// so the package's code can write it, and the deploy names as kept only what
// the package lacks.
test('a word a package took over is written as the package says it', async () => {
  assertStringIncludes(
    handed,
    'kept, not in vocab.json (the rows are there): tmux.old —',
  )
  // The package's own property, which the app never declared, is the
  // store's now; the rows written before are still there.
  let q = minted(
    await tender.tool('graph_apply', {
      app: 'panes',
      entities: [
        { entity: { eid: '$s' }, doc: { title: 'shell' } },
        { entity: { eid: '$q' }, tmux: { pane: '%2', of: '$s' } },
      ],
    }),
    '$q',
  )
  let panes = JSON.parse(
    await tender.tool('graph_query', {
      app: 'panes',
      q: `.tmux&.entity.eid=${firstPane},${q}`,
    }),
  ) as { tmux: Record<string, string> }[]
  assertEquals(panes.map((p) => [p.tmux.pane, p.tmux.old]), [
    ['%1', 'kept'],
    ['%2', undefined],
  ])
})

// A package grows a word the app's store held as its own before the package
// took it over (as @yaks/print grew PrintBound's print_service, T-6839): the
// app's next release plants it, though the app's own files say nothing new.
test('a property a package adds is written after the app is released again', async () => {
  let tmux = vocabFacets['@yaks/tmux']!.docs!.find((d) => d.$defs?.tmux)!
  let props = tmux.$defs!.tmux!.properties!
  let pane = () =>
    tender.tool('graph_apply', {
      app: 'panes',
      entities: [{ entity: { eid: '$g' }, tmux: { pane: '%3', grew: 'y' } }],
    })
  try {
    await assertRejects(pane)
    props.grew = txt
    await tender.tool('app_deploy', { app: 'panes' })
    await pane()
  } finally {
    delete props.grew
  }
})

// One word, one home (T-32728): a second app in the space naming a word the
// space already has uses it there — nothing is planted twice, the writes land
// in the home store, a new property grows the home's table, and a shape
// conflict is the only refusal.
test('a word the space already has is used where it lives', async () => {
  let jeff = await k.account()
  let agent = connector(k, jeff.cookie)
  let manifest = async (
    slug: string,
    defs: Record<string, Record<string, unknown>>,
  ) => {
    await agent.tool('app_files', {
      app: slug,
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(defs),
    })
    return await agent.tool('app_deploy', { app: slug })
  }
  let made = async (
    slug: string,
    defs: Record<string, Record<string, unknown>>,
  ) => {
    await agent.tool('app_new', { blank: true, slug, title: slug })
    return await manifest(slug, defs)
  }
  // The reading list says `book` first, so `book` is the reading list's.
  await made('reading-list', { book: { title: txt, pages: num } })
  // The lending app says it second: the deploy plants its own word and
  // names where the shared one lives.
  let second = await made('lending', {
    book: { title: txt },
    loan: { to: txt },
  })
  assertStringIncludes(
    second,
    'uses: book from reading-list',
  )
  assertStringIncludes(second, 'components: loan')
  assertEquals(second.includes('components: book'), false)
  // The reading list documents `book`; the lending app owes only `loan`.
  assertStringIncludes(second, 'no description yet: loan — ')

  // A book written through the lending app lands in the reading list's
  // store, because that is where the word lives.
  let said = await agent.tool('graph_apply', {
    app: 'lending',
    entities: [{ entity: { eid: '$b' }, book: { title: 'Piranesi' } }],
  })
  let piranesi = minted(said, '$b')
  let rows = async (filter: string, app?: string) =>
    JSON.parse(
      await agent.tool('graph_query', { filter, ...(app ? { app } : {}) }),
    ) as {
      entity: { eid: string }
      book?: { title?: string } & Record<string, unknown>
    }[]
  assertEquals(
    (await rows('.book', 'reading-list')).map((r) => r.entity.eid),
    [piranesi],
  )
  // And there is no second copy: the fan-out answers one bundle, and the
  // lending app reads the book where it lives, as its pages do (T-132924),
  // while a store refuses a word it neither planted nor uses. Two stores
  // live in one isolate, so this used to depend on which of them parsed
  // first — the grammar's learned words were process-wide, and the answer
  // was an empty row set where a refusal is owed (T-32814). The vocabulary
  // now rides the parse, per store handle, so the refusal is the store's
  // own, every run.
  assertEquals((await rows(`id=${piranesi}`))[0].book!.title, 'Piranesi')
  assertEquals(
    (await rows('.book', 'lending')).map((r) => r.entity.eid),
    [piranesi],
  )
  // The text to guard lives in the home, not the explicitly named app.
  await agent.tool('graph_apply', {
    app: 'lending',
    edits: [{
      id: piranesi,
      text: [{ path: 'book.title', append: ' (loan)' }],
    }],
  })
  assertEquals(
    (await rows(`id=${piranesi}`, 'reading-list'))[0].book!.title,
    'Piranesi (loan)',
  )
  let refused = (filter: string, app: string) =>
    agent.tool('graph_query', { filter, app }).then(
      () => '',
      (e: Error) => e.message,
    )
  assertStringIncludes(
    await refused('.loan', 'reading-list'),
    'unknown prop: .loan',
  )

  // A property the lending app adds to the shared word grows the HOME's
  // table, additively — and is then writable from either app. A command of
  // the lending app may name the borrowed word — the word is this app's to
  // write either way — and the call goes where it lives.
  let lent = { book: { title: txt, isbn: txt }, loan: { to: txt } }
  let shelve = {
    description: 'Add a book to the shelf',
    input: { title: txt },
    required: ['title'],
    apply: { book: { title: '$title' } },
  }
  let every = { description: 'Every book', query: '.book' }
  await agent.tool('app_files', {
    app: 'lending',
    op: 'write',
    path: 'vocab.json',
    content: vocabFile(lent, { shelve, shelf: every }),
  })
  let grew = await agent.tool('app_deploy', { app: 'lending' })
  assertStringIncludes(grew, 'added: book.isbn')
  assertStringIncludes(grew, 'commands: shelve, shelf')
  await agent.tool('graph_apply', {
    app: 'lending',
    entities: [{ entity: { eid: piranesi }, book: { isbn: '978' } }],
  })
  assertEquals(
    (await rows(`id=${piranesi}`, 'reading-list'))[0].book!.isbn,
    '978',
  )
  await agent.tool('command', {
    name: 'shelve',
    args: { title: 'Solenoid' },
  })
  // One store holds both books: the reading list's, where `book` lives.
  assertEquals(
    (await rows('.book', 'reading-list')).map((r) => r.book!.title).sort(),
    ['Piranesi (loan)', 'Solenoid'],
  )
  // And the lending app's own read command answers from there too.
  let shelf = await agent.call('tools/call', {
    name: 'command',
    arguments: { name: 'shelf' },
  })
  assertStringIncludes(shelf.content[0].text, 'shelf: 2 rows')

  // A command in the file it was once declared in is refused, in the
  // sentence that says where it goes now (T-38021); a command written with
  // the old {{arg}} hole is @yaks/tools declared_test.ts's.
  await agent.tool('app_files', {
    app: 'lending',
    op: 'write',
    path: 'tools.json',
    content: JSON.stringify({ shelf: { description: 'x', query: '.book' } }),
  })
  let stray = await assertRejects(() =>
    agent.tool('app_deploy', { app: 'lending' })
  ) as Error
  assertStringIncludes(
    stray.message,
    'tools.json is not read: a command is a $defs entry in vocab.json',
  )
  await agent.tool('app_files', {
    app: 'lending',
    op: 'delete',
    path: 'tools.json',
  })
  // The one refusal, a property of two types, is vocab_test.ts's `homed`,
  // which a deploy asks before it stages anything.
})

test('a release with local words reads and writes its own records', async () => {
  let space = unique('local-words')
  let them = await seed(k, [{ slug: space, apps: ['family', 'history'] }])
  let agent = connector(k, them.cookie)
  let deploy = async (app: string, local: boolean) => {
    await agent.tool('app_files', {
      space,
      app,
      path: 'vocab.json',
      content: JSON.stringify({
        ...JSON.parse(vocabFile({ subject: { name: txt } })),
        local,
      }),
    })
    return agent.tool('app_deploy', { space, app })
  }
  // A local manifest homes a word its sibling homes too (vocab_test.ts's
  // `homed`), and the release plants it in its own store.
  await deploy('family', false)
  assertStringIncludes(await deploy('history', true), 'components: subject')
  let save = (app: string, name: string) =>
    agent.tool('graph_apply', {
      space,
      app,
      entities: [{ entity: { eid: '$subject' }, subject: { name } }],
    })
  await save('family', 'Family')
  await save('history', 'History')
  for (let [app, name] of [['family', 'Family'], ['history', 'History']]) {
    let response = await k.at(
      `${space}.yaks.app`,
      `/${app}/api/query?q=.subject`,
      { headers: { cookie: them.cookie } },
    )
    let rows = await response.json() as { subject: { name: string } }[]
    assertEquals(rows.map((row) => row.subject.name), [name])
  }
})

test('a page queries a borrowed word at its home', async () => {
  let flame74 = unique('flame74')
  let them = await seed(k, [{
    slug: flame74,
    apps: ['probe', 'vale'],
  }])
  let agent = connector(k, them.cookie)
  let deploy = async (app: string) => {
    await agent.tool('app_files', {
      space: flame74,
      app,
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ fire: { village: txt } }),
    })
    return await agent.tool('app_deploy', { space: flame74, app })
  }
  await deploy('probe')
  assertStringIncludes(
    await deploy('vale'),
    'uses: fire from probe',
  )

  let saved = await agent.tool('graph_apply', {
    space: flame74,
    app: 'vale',
    entities: [{
      entity: { eid: '$fire' },
      fire: { village: 'Vale' },
      doc: { title: 'Campfire' },
    }],
  })
  let eid = minted(saved, '$fire')
  await agent.tool('graph_apply', {
    space: flame74,
    app: 'probe',
    entities: [{ entity: { eid: '$other' }, doc: { title: 'Probe' } }],
  })

  let page = (path: string, app = 'vale') =>
    k.at(`${flame74}.yaks.app`, `/${app}/api/${path}`, {
      headers: { cookie: them.cookie },
    })
  let speaks = async () => {
    let docs = await (await page('vocab.json')).json() as {
      $defs?: Record<string, unknown>
    }[]
    return docs.some((doc) => !!doc.$defs?.fire)
  }
  assertEquals(await speaks(), true)
  let before = await page('query?.fire')
  assertEquals(before.status, 200)
  let [fire] = await before.json()
  assertEquals(fire.entity.eid, eid)
  assertEquals(fire.fire.village, 'Vale')
  assertEquals(
    (await (await page('query?.fire&?doc')).json())[0].doc.title,
    'Campfire',
  )
  assertEquals(await (await page('query?.fire&.count')).json(), { count: 1 })
  assertEquals(
    (await (await page('query?.doc')).json()).map((
      r: { doc: { title: string } },
    ) => r.doc.title),
    ['Campfire'],
  )

  let versions = await agent.tool('app_versions', {
    space: flame74,
    app: 'vale',
  })
  await agent.tool('app_delete', { space: flame74, app: 'probe' })
  assertEquals(
    await agent.tool('app_versions', { space: flame74, app: 'vale' }),
    versions,
  )
  assertEquals(await speaks(), true)
  // The word moves to its first borrower, and a second borrower would use
  // it there (manifest_test.ts's `rehome`).
  let deleted = await page('query?.fire')
  assertEquals(deleted.status, 200)
  assertEquals(await deleted.json(), [])
  let newFire = await agent.tool('graph_apply', {
    space: flame74,
    app: 'vale',
    entities: [{ entity: { eid: '$new' }, fire: { village: 'New' } }],
  })
  let newEid = minted(newFire, '$new')
  assertEquals(
    (await (await page('query?.fire')).json()).map((
      r: { entity: { eid: string } },
    ) => r.entity.eid),
    [newEid],
  )

  await agent.tool('app_restore', {
    space: flame74,
    app: 'probe',
  })
  let kept = await k.at(
    `${flame74}.yaks.app`,
    '/probe/api/query?.fire',
    {
      headers: { cookie: them.cookie },
    },
  )
  assertEquals(kept.status, 200)
  assertEquals((await kept.json())[0].entity.eid, eid)
})

test('trash restores a borrowed marker missing from its home declaration', async () => {
  let slug = unique('borrowed-marker')
  let them = await seed(k, [{ slug, apps: ['home', 'reader'] }])
  let agent = connector(k, them.cookie)
  let deploy = async (app: string, defs: Parameters<typeof vocabFile>[0]) => {
    await agent.tool('app_files', {
      space: slug,
      app,
      path: 'vocab.json',
      content: vocabFile(defs),
    })
    return await agent.tool('app_deploy', { space: slug, app })
  }
  await deploy('home', { marked_page: {}, shelf_note: { words: txt } })
  assertStringIncludes(
    await deploy('reader', { marked_page: {} }),
    'uses: marked_page from home',
  )
  // A release of the home that stops naming the marker keeps it while the
  // reader borrows it (vocab_test.ts's `lending`); the recovery is
  // manifest_test.ts's `handed`, and this is the door that asks it.
  let space = (await k.dir.space(slug))!
  let home = (await k.dir.app(space, 'home'))!
  let kept = await declarationOf(k.env, space, home)
  assert(kept.vocab.$defs?.marked_page)

  // Releases made before this fix dropped a property-free component even
  // while another app borrowed it. Keep that old declaration as the input
  // to the trash door.
  let { marked_page: _, ...defs } = kept.vocab.$defs
  let release = crypto.randomUUID()
  await keepDeclaration(k.env, space, home, release, {
    ...kept,
    vocab: { ...kept.vocab, $defs: defs },
  })
  await k.dir.stamp({
    entities: [{
      entity: { eid: home.eid },
      app: { declaration: release },
    }],
  })
  assertStringIncludes(
    await agent.tool('app_delete', { space: slug, app: 'home' }),
    'is in the trash',
  )
  let saved = await agent.tool('graph_apply', {
    space: slug,
    app: 'reader',
    entities: [{ entity: { eid: '$marked' }, marked_page: {} }],
  })
  let response = await k.at(
    `${slug}.yaks.app`,
    '/reader/api/query?.marked_page',
    {
      headers: { cookie: them.cookie },
    },
  )
  assertEquals(response.status, 200)
  assertEquals(
    (await response.json())[0].entity.eid,
    minted(saved, '$marked'),
  )
})

// Which prose is worth finding is the vocabulary's sentence (T-37546):
// @yaks/doc says `"search": true` of its title and body, and an app says it of
// its own properties, beside the type, in the one JSON Schema form the
// guide teaches.
test('an app declares which of its own properties are searched', async () => {
  let jeff = await k.account()
  let agent = connector(k, jeff.cookie)
  let manifest = async (slug: string, vocab: unknown) => {
    await agent.tool('app_files', {
      app: slug,
      op: 'write',
      path: 'vocab.json',
      content: JSON.stringify(vocab),
    })
    return await agent.tool('app_deploy', { app: slug })
  }
  let made = async (slug: string, vocab: unknown) => {
    await agent.tool('app_new', {
      blank: true,
      slug,
      title: slug,
      access: 'public',
    })
    return await manifest(slug, vocab)
  }
  let recipe = (props: Record<string, unknown>) => ({
    $defs: {
      recipe: {
        component: true,
        type: 'object',
        properties: props,
      },
    },
  })
  let titles = async (text: string) =>
    (await agent.answer('search', { text })).rows.map((r) =>
      (r.hit as Hit).title
    )

  await made(
    'kitchen',
    recipe({
      note: { type: 'string' },
      serves: { type: 'number' },
    }),
  )
  let cake = minted(
    await agent.tool('graph_apply', {
      app: 'kitchen',
      entities: [{
        entity: { eid: '$r' },
        doc: { title: 'Lemon cake' },
        recipe: { note: 'zest the marzipan', serves: 4 },
      }],
    }),
    '$r',
  )
  // Declared searched by nobody, the note is stored, readable, and not found.
  assertEquals(await titles('marzipan'), [])

  // The property says so, and the index is cut from the declaration — the row
  // already written is found by the word in it, because a schema that moved
  // rebuilds the index off the rows it mirrors (graph.ts `#build`).
  await manifest(
    'kitchen',
    recipe({
      note: { type: 'string', search: true },
      serves: { type: 'number' },
    }),
  )
  assertEquals(await titles('marzipan'), ['Lemon cake'])

  // A sibling app borrows the word and brings a searched property of its own.
  // The property is planted in the home's table, and its keywords travel with
  // it — the deploy writes the home's whole manifest back, so this is also
  // where the home's own `search` would be erased if that manifest went back
  // as types alone.
  let second = await made(
    'menus',
    recipe({
      blurb: { type: 'string', search: true },
    }),
  )
  assertStringIncludes(
    second,
    'uses: recipe from kitchen',
  )
  await agent.tool('graph_apply', {
    app: 'menus',
    entities: [{
      entity: { eid: cake },
      recipe: { blurb: 'a citrus tearoom favourite' },
    }],
  })
  assertEquals(await titles('tearoom'), ['Lemon cake'])
  assertEquals(await titles('marzipan'), ['Lemon cake'])

  // The word has one HOME, and the door speaks the UNION of what the home and
  // its borrowers declare (agent.ts `spoken`): the schema an agent reads
  // names the borrowed property too, where the home's own manifest alone
  // would have left an app unable to discover a property it deployed itself.
  assertEquals(
    await agent.narrow(
      'graph_schema',
      {},
      '.["$defs"].recipe.properties | keys',
    ),
    ['blurb', 'note', 'serves'],
  )
  await agent.tool('graph_apply', {
    entities: [{
      entity: { eid: cake },
      recipe: { blurb: 'still warm from the oven' },
    }],
  })
  assertEquals(await titles('oven'), ['Lemon cake'])

  await agent.tool('app_files', {
    app: 'kitchen',
    path: 'index.html',
    content: '<h1>Published</h1>',
  })
  await agent.tool('app_deploy', { app: 'kitchen' })
  let page = () => k.at(`${jeff.name}.yaks.app`, '/kitchen/')
  let versions = await agent.tool('app_versions', { app: 'kitchen' })

  // A number holds no words. The deploy refuses the manifest in @yaks/vocab's
  // own sentence rather than planting an index over nothing, and refuses it
  // whole: the property that was searched still is.
  await agent.tool('app_files', {
    app: 'kitchen',
    op: 'write',
    path: 'vocab.json',
    content: JSON.stringify(recipe({
      note: { type: 'string', search: true },
      serves: { type: 'number', search: true },
    })),
  })
  await agent.tool('app_files', {
    app: 'kitchen',
    path: 'index.html',
    content: '<h1>Candidate</h1>',
  })
  assertStringIncludes(await (await page()).text(), '<h1>Published</h1>')
  let why = (await assertRejects(
    () => agent.tool('app_deploy', { app: 'kitchen' }),
    Error,
  )).message
  assertStringIncludes(why, 'recipe.serves is searched but holds no prose')
  assertStringIncludes(await (await page()).text(), '<h1>Published</h1>')
  assertEquals(await agent.tool('app_versions', { app: 'kitchen' }), versions)
  assertEquals(
    await agent.tool('app_files', {
      app: 'kitchen',
      op: 'read',
      path: 'index.html',
    }),
    '<h1>Candidate</h1>',
  )
  assertEquals(await titles('marzipan'), ['Lemon cake'])
})
