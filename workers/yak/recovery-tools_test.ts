import { cleanup, equal, ok, test, throws } from '@yaks/testing'
import { mint, minted, token } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { short } from '@yaks/id'
import { toolEid } from '@yaks/tools'
import {
  accepted,
  connector,
  fresh,
  meta,
  seed,
  signIn,
  unique,
} from './probe.ts'

let k = await fresh()
cleanup(() => k.stop())
let space = unique('recovery')
let other = unique('recovery')
let them = await seed(k, [
  { slug: other, apps: ['shell', 'shelfs', 'shelf', 'shelve', 'recipes'] },
  { slug: space, apps: ['notes'] },
])
let owner = connector(k, them.cookie)

test('graph_apply assigns ids to anonymous bundles and returns the stored docs', async () => {
  let at = { space: other, app: 'shelfs' }
  let doc = { title: 'A new document' }
  let add = (check: boolean) =>
    owner.answer('graph_apply', { ...at, check, bundles: [{ doc }, { doc }] })
  let read = async () =>
    (await owner.answer('graph_query', {
      ...at,
      q: '.doc.title="A new document"',
    })).rows.map((row) => row.entity.eid).sort()
  let ids = (rows: Awaited<ReturnType<typeof add>>['rows']) =>
    rows.filter((row) => row.doc).map((row) => {
      equal(row.doc, doc)
      equal(row.$alias, undefined)
      ok(minted(row.entity.eid))
      return row.entity.eid
    }).sort()
  equal(new Set(ids((await add(true)).rows)).size, 2)
  equal(await read(), [])
  let written = ids((await add(false)).rows)
  equal(new Set(written).size, 2)
  equal(await read(), written)
})

test('a stale execution claim names its runner and how to read the outcome', async () => {
  let call = mint()
  let runner = mint()
  let at = { space: other, app: 'recipes' }
  await owner.tool('graph_apply', {
    ...at,
    bundles: [
      { entity: { eid: runner }, doc: { title: 'Runner' } },
      { entity: { eid: call }, execution: { by: runner } },
    ],
  })
  let error = await throws(
    () =>
      owner.tool('graph_apply', {
        ...at,
        bundles: [{
          entity: { eid: call },
          execution: { by: null },
          $was: { execution: { by: null } },
        }],
      }),
    `The execution claim for call ${call} belongs to runner ${runner}`,
  )
  ok(String(error).includes(`.result.call=${call}`))
  ok(String(error).includes(token(runner)!))
})

test('graph_apply names the entity and field when a text replacement has no text', async () => {
  let id = them.eids[`${other}/shelf`]
  for (let path of [undefined, 'content.body']) {
    await throws(
      () => owner.tool('graph_apply', { id, path }),
      `Give text to replace ${path ?? 'doc.body'} on entity ${id}`,
    )
  }
})

test('graph_apply distinguishes an empty batch from a bundle with no change', async () => {
  for (let arg of ['bundles', 'entities']) {
    equal(
      JSON.parse(await owner.tool('graph_apply', { space: other, [arg]: [] })),
      [],
    )
  }
  let { message } = await throws(
    () =>
      owner.tool('graph_apply', {
        space: other,
        app: 'shelf',
        bundles: [{ entity: { eid: '$address' } }],
      }),
    'No bundle has a change to route',
  ) as Error
  let example = /For example, bundles: (\[[^\n]+\])/.exec(message)?.[1]
  ok(example, message)
  let result = await owner.answer('graph_apply', {
    space: other,
    app: 'shelf',
    check: true,
    bundles: JSON.parse(example!.replace('<eid>', '$example')),
  })
  ok(result.rows.some((row) => (row.doc as { title?: string })?.title == '…'))
})

test('graph_apply shows a working $app example and counts a longer list of candidates', async () => {
  let bundle = { doc: { title: 'Shared component' } }
  let args = { space: other, check: true, bundles: [bundle] }
  let { message } = await throws(
    () => owner.tool('graph_apply', args),
    '5 candidate apps',
  ) as Error
  let app = /"\$app": "([^"]+)"/.exec(message)?.[1]
  ok(app, message)
  ok(message.endsWith('5 candidate apps'), message)
  let out = await owner.answer('graph_apply', {
    ...args,
    bundles: [{ ...bundle, $app: app }],
  })
  ok(
    out.rows.some((b) =>
      (b.doc as { title?: string })?.title == bundle.doc.title
    ),
  )
})

let trash = them.eids[`${space}/notes`]
let guest = await signIn(k)
await owner.tool('member_add', { space, email: guest.email, role: 'editor' })
await accepted(k, guest.email, guest.cookie)
let editor = connector(k, guest.cookie)
await owner.tool('graph_apply', {
  space,
  app: 'notes',
  bundles: [{ entity: { eid: '$row' }, doc: { title: 'Saved' } }],
})
await owner.tool('app_delete', { space, app: 'notes' })

for (
  let [name, args] of [
    ['app_list', {}],
    ['app_files', { op: 'list' }],
    ['graph_apply', { check: true, bundles: [{ doc: { title: 'Test' } }] }],
    ['app_errors', {}],
    ['app_versions', {}],
    ['store_inspect', {}],
  ] as const
) {
  test(`${name} lists active app slugs ranked by the missing name`, async () => {
    let app = 'shelv.f52dc2'
    let { message } = await throws(
      () => owner.tool(name, { space: other, app, ...args }),
      `no app ${app} in ${other}`,
    ) as Error
    let hints = /Active apps \(closest first\): ([^.]+)/.exec(message)?.[1]
      .split(', ')
    equal(hints, ['shelve', 'shelf', 'shell', 'shelfs', 'recipes'])
    ok(message.includes(`app_list(space: '${other}')`), message)
    let listed = await owner.narrow(
      'app_list',
      { space: other },
      '.result[0].output.value.spaces[0].apps | map(.slug)',
    )
    equal((listed as string[]).sort(), [
      'recipes',
      'shelf',
      'shelfs',
      'shell',
      'shelve',
    ])
    await owner.tool(name, { space: other, app: hints![0], ...args })
  })

  test(`${name} points a nonmember to their own app listing`, async () => {
    let refusal = (app: string) =>
      throws(
        () => editor.tool(name, { space: other, app, ...args }),
        'app_list()',
      ) as Promise<Error>
    let known = await refusal('shelf')
    let missing = await refusal('nonexistent')
    equal(known.message, missing.message)
    ok(/Your spaces are ([^.]+)/.exec(known.message)?.[1].includes(space))
    let listed = await editor.narrow(
      'app_list',
      {},
      '.result[0].output.value.spaces | map(.slug)',
    ) as string[]
    ok(listed.includes(space) && !listed.includes(other))
  })
}

test('app_versions accepts the qualified app reference from its refusal', async () => {
  let { message } = await throws(
    () => owner.tool('app_versions', { app: `${other}/shelv` }),
    `no app shelv in ${other}`,
  ) as Error
  let retry = ok(/Retry with (\{[^\n]+?\})/.exec(message)?.[1], message)
  let args = JSON.parse(retry)
  equal(args, { app: `${other}/shelve` })
  equal(
    await owner.tool('app_versions', args),
    `${other}/shelve has not been deployed`,
  )
})

test('preview and file writes refuse a stranger and admit the platform admin', async () => {
  let admin = connector(k, k.owner.cookie)
  let at = { space: other, app: 'shelf' }
  for (
    let [name, args] of [
      ['app_preview', { screenshot: false, released: false }],
      ['app_files', { op: 'write', path: 'index.html', content: 'changed' }],
    ] as const
  ) {
    let ordinary = await throws(
      () => editor.tool(name, { ...at, ...args }),
      `not a member of ${other}`,
    ) as Error
    let spaces = /Your spaces are ([^.]+)/.exec(ordinary.message)?.[1]
    ok(spaces?.split(', ').includes(space), ordinary.message)
    await admin.tool(name, { ...at, ...args })
  }
})

test('a missing name in a space with only trashed apps points to its trash', async () => {
  let { message } = await throws(
    () => owner.tool('store_inspect', { space, app: 'note' }),
    `no app note in ${space}`,
  ) as Error
  ok(message.includes(`app_list(space: '${space}')`), message)
  ok(!message.includes('Closest app names:'), message)
})

test('an owner inspects a trashed store by its slug or listed eid without restoring it', async () => {
  for (let app of ['notes', trash]) {
    equal(
      await owner.narrow(
        'store_inspect',
        { space, app },
        '.result[0].output.value | has("physical")',
      ),
      true,
    )
    ok(
      (await owner.narrow(
        'store_writes',
        { space, app, recent: true },
        '.result[0].output.value.writes | length',
      ) as number) > 0,
    )
  }
  equal(
    await owner.narrow(
      'app_list',
      { space },
      '.result[0].output.value.spaces[0].trash[0].eid',
    ),
    trash,
  )
  equal(
    (await k.at(`${space}.yaks.app`, '/notes/api/query?q=.doc')).status,
    404,
  )
})

test('an editor cannot inspect a trashed store or its retained writes', async () => {
  for (let name of ['store_inspect', 'store_writes']) {
    await throws(
      () => editor.tool(name, { space, app: trash }),
      `not an owner of ${space}`,
    )
  }
})

let admin = connector(k, k.owner.cookie)
let directoryQuery = (q: string) =>
  admin.answer('graph_query', { app: 'yak/platform', q })

test('graph_query filters and projects the directory’s computed execution state', async () => {
  let [call, answer] = [mint(), mint()]
  await meta(k).apply([
    { entity: { eid: call }, execution: { by: k.owner.person } },
  ])
  let read = async (state: string) =>
    (await directoryQuery(
      `.eid=${call}&.execution.state=${state}&.fields=execution.state`,
    )).rows.map((row) => row.execution)
  equal(await read('running'), [{ state: 'running' }])
  await meta(k).apply([
    { entity: { eid: answer }, result: { call } },
  ])
  equal(await read('running'), [])
  equal(await read('done'), [{ state: 'done' }])
})

let directoryRetry = async (q: string, repair = 'Try q:') => {
  let { message } = await throws(() => directoryQuery(q), repair) as Error
  let retry = /(?:Try|send) q: ("(?:\\.|[^"\\])+")/.exec(message)?.[1]
  ok(retry, message)
  return directoryQuery(JSON.parse(retry!))
}

test('directory query retries read the requested release, person and service fields', async () => {
  let app = them.eids[`${other}/shelf`]
  let connection = mint()
  await meta(k).apply([{
    entity: { eid: connection },
    connection: {
      owner: them.person,
      integration: `app-${app}`,
      scopes: ['quote'],
    },
  }])
  let { rows: release } = await directoryRetry(
    `.eid=${app}&.fields=app.slug,app.release`,
  )
  equal(
    release[0].app,
    (await directoryQuery(
      `.eid=${app}&.fields=app.slug,app.version`,
    )).rows[0].app,
  )
  let { rows: people } = await directoryRetry(
    `.eid=${them.person}&.fields=entity.eid,person.name`,
  )
  equal(people[0].doc, { title: them.name })
  let { rows: grants } = await directoryRetry(
    `.eid=${connection}&.fields=entity.eid,service_connection`,
  )
  equal((grants[0].connection as { scopes: string[] }).scopes, ['quote'])
})

test('querying a refusal report by call or connector session gives a retry for its occurrences', async () => {
  let [report, source, another, session] = Array.from({ length: 4 }, mint)
  let sources = [source, another]
  let occurrencesOf = sources.map((source, i) => ({
    entity: { eid: identityEid('tool_refusal', [source]) },
    tool_refusal: { tool: 'graph_query', source, session },
    counted: { report },
    refusal: { code: i ? 'Unsupported' : 'Unknown' },
  }))
  await meta(k).apply([
    { entity: { eid: report }, refusal_report: {} },
    ...sources.map((eid) => ({ entity: { eid }, doc: { title: 'Call' } })),
    ...occurrencesOf,
  ])
  let ids = sources.map((eid) => short(eid).slice(1)).join(',')
  let { rows: calls } = await directoryRetry(
    `.counted.report=${short(report)}&.tool.call=${ids}&*`,
  )
  let expected = occurrencesOf.map((r) => r.entity.eid).sort()
  equal(calls.map((r) => r.entity.eid).sort(), expected)
  let filter = `.counted.report=${short(report)}`
  let { rows: byCode } = await directoryRetry(
    `${filter}&.tool_refusal.code=Unknown&.fields=refusal.code`,
  )
  let { rows: byCall } = await directoryRetry(
    `${filter}&.tool_refusal.call=${source}&.fields=tool_refusal.source`,
  )
  equal(byCode.map((r) => [r.entity.eid, r.refusal]), [
    [occurrencesOf[0].entity.eid, { code: 'Unknown' }],
  ])
  equal(byCall.map((r) => [r.entity.eid, r.tool_refusal]), [
    [occurrencesOf[0].entity.eid, { source }],
  ])
  let { rows: visible } = await directoryRetry(
    `${filter}&._privacy`,
    'send q:',
  )
  equal(visible.map((r) => r.entity.eid).sort(), expected)
  let { tools } = await admin.call('tools/list')
  let { description } = tools.find((t: { name: string }) =>
    t.name == 'graph_query'
  )
  let schema = await admin.tool('graph_schema', {
    app: 'yak/platform',
    component: 'tool_refusal',
  })
  for (let said of [description, schema]) {
    for (
      let name of ['counted.report', 'tool_refusal.source', 'refusal.code']
    ) {
      ok(said.includes(name), name)
    }
  }
  let { rows: occurrences } = await directoryRetry(
    `.entity.eid=${session}&.fields=entity.eid,session.id,session.source`,
    'connector instrument ID',
  )
  equal(occurrences.map((r) => r.entity.eid).sort(), expected)
})

test('directory queries for internal privacy metadata point to private apps', async () => {
  let app = String(
    (await owner.answer('app_new', {
      space,
      slug: 'private',
      title: 'Private fixture',
      access: 'private',
      blank: true,
    })).value?.eid,
  )
  let { rows } = await directoryRetry('._privacy', 'send q:')
  equal(rows.find((r) => r.entity.eid == app)?.app, {
    slug: 'private',
    access: 'private',
  })
  let { rows: fromSpace } = await directoryRetry(
    `.space.slug=${space}&.fields=space.slug,access.mode`,
    'send q:',
  )
  equal(fromSpace.find((r) => r.entity.eid == app)?.app, {
    slug: 'private',
    access: 'private',
  })
  for (
    let q of [
      '.app&.access.mode=private&.fields=app.slug,access.mode',
      '.app.access=private&.fields=app.path,app.access',
    ]
  ) {
    let { rows } = await directoryRetry(`.eid=${app}&${q}`)
    equal(rows.map((r) => r.app), [{ slug: 'private', access: 'private' }])
  }
  let schema = await admin.tool('graph_schema', {
    app: 'yak/platform',
    component: 'app',
  })
  ok(schema.includes('app.space.space.slug'))
  ok(schema.includes('.app.access=private'))
})

test('graph_query teaches how to read a recorded tool call and its result', async () => {
  let app = 'yak/platform'
  let name = 'graph_query'
  let [tool, call, result] = [toolEid(name), mint(), mint()]
  let value = { found: 1 }
  await meta(k).apply([
    { entity: { eid: tool }, tool: { name } },
    { entity: { eid: call }, call: { to: tool, name: 'caller_spelling' } },
    { entity: { eid: result }, result: { call, ms: 1, value } },
  ])
  let ask = (q: string) => admin.answer('graph_query', { app, q })
  let refused = (q: string) =>
    admin.tool('graph_query', { app, q }).then(
      () => '',
      (e: Error) => e.message,
    )
  let { tools } = await admin.call('tools/list')
  let { description } = tools.find((t: { name: string }) =>
    t.name == 'graph_query'
  )
  let schema = await admin.tool('graph_schema', {
    app,
    component: ['call', 'result'],
  })
  for (let said of [description, schema]) {
    let nameQuery = /\.call\.to\.tool\.name=graph_query/.exec(said)?.[0]
    let resultQuery = /\.result\.call=<call-eid>&\.fields=result/.exec(said)
      ?.[0]
    ok(nameQuery && resultQuery, said)
    equal(
      (await ask(`${nameQuery}&.eid=${call}`)).rows.map((r) => r.entity.eid),
      [call],
    )
    equal(
      (await ask(resultQuery!.replace('<call-eid>', call))).rows.map((r) =>
        r.result
      ),
      [
        { call, ms: 1, value },
      ],
    )
  }
  for (
    let q of [
      '.result&.fields=results',
      '.call&.fields=results',
      '.call&.results?',
    ]
  ) {
    let message = await refused(q)
    let retry = /send q: "([^"]+)"/.exec(message)?.[1]
    ok(retry, message)
    let { rows } = await ask(retry!.replace('<call-eid>', call))
    equal(rows.map((r) => r.result), [{ call, ms: 1, value }])
  }
  let message = await refused(`.call.tool=${name}&.eid=${call}&.limit=1`)
  let retry = /Try q: ("[^"]+")/.exec(message)?.[1]
  ok(retry, message)
  equal((await ask(JSON.parse(retry!))).rows.map((r) => r.entity.eid), [call])
  equal(
    (await ask(`.call.name=caller_spelling`)).rows.map((r) => r.entity.eid),
    [call],
  )
  equal(
    (await ask(`.call&.results&.eid=${call}`)).rows.map((r) => r.entity.eid),
    [
      call,
    ],
  )
  let named = await ask(`.eid=${call}&.fields=call.to.tool.name`)
  equal(named.rows.find((r) => r.entity.eid == tool)?.tool, { name })
})

test('graph_query explains a bare .is as an unknown component or kind', async () => {
  let app = `${other}/shelf`
  for (let q of ['.is', '(.is|.doc)&.limit=1']) {
    let { message } = await throws(
      () => owner.tool('graph_query', { app, q }),
      '.is names no component or kind',
    ) as Error
    ok(message.includes('schema'), message)
    ok(message.includes('.recipe'), message)
    ok(!/\bunknown\b.*\bunknown\b|\.order\b/i.test(message), message)
  }
})

test('graph_query gives syntax and vocabulary guidance for ordering guesses', async () => {
  let ask = (q: string) => admin.tool('graph_query', { app: 'yak/platform', q })
  let order = '.order=-tool_refusal.at'
  await throws(
    () => ask('.tool_refusal&.tool_refusal.at:desc&.limit=1'),
    order,
  )
  // A direction in words reads as the order it can only mean.
  for (let said of [order, '.order=tool_refusal.at:desc']) {
    ok(Array.isArray(JSON.parse(await ask(`.tool_refusal&${said}&.limit=1`))))
  }

  for (
    let [guess, mentioned] of [
      ['.order=slug', '.app.slug'],
      ['.order=is', 'called is '],
    ]
  ) {
    let { message } = await throws(
      () => ask(`.app&${guess}&.limit=1`),
      '.order=-created.at',
    ) as Error
    ok(message.includes(mentioned), message)
  }

  let { message } = await throws(
    () => ask('.app&.grave&.limit=1'),
    'called grave',
  ) as Error
  ok(!message.includes('.order'), message)
})

test('graph_query reads a bare slug in the selected directory kind', async () => {
  let ask = (q: string) => admin.tool('graph_query', { app: 'yak/platform', q })
  for (
    let [selector, short, full] of [
      ['.app', '.slug', '.app.slug'],
      ['.kind=space', '.slug=yak', '.space.slug=yak'],
    ]
  ) {
    let [bare, qualified] = await Promise.all(
      [short, full].map(async (filter) =>
        JSON.parse(await ask(`${selector}&${filter}&.limit=2&*`))
      ),
    )
    ok(bare.length)
    equal(bare, qualified)
  }
  let { message } = await throws(
    () => ask('(.app|.space)&.slug=yak&.limit=2'),
    '.app.slug',
  ) as Error
  ok(message.includes('.space.slug'), message)
})

for (let q of ['.app&.tombstone', '.app.trashed']) {
  test(`a directory query of ${q} teaches a query that lists the trashed app`, async () => {
    let no = await admin.tool('graph_query', { app: 'yak/platform', q })
      .then(() => '', (e: Error) => e.message)
    if (q == '.app.trashed') {
      ok(no.startsWith('graph_query: unknown property: app.trashed'), no)
      ok(no.includes('a component is no property of another'), no)
      ok(no.includes('.app&.trashed for presence'), no)
    } else ok(no.includes('there is no tombstone component'), no)
    let suggestion = /send q: '([^']+)'/.exec(no)?.[1]
    ok(suggestion, no)
    let rows = JSON.parse(
      await admin.tool('graph_query', {
        app: 'yak/platform',
        q: suggestion,
      }),
    )
    ok(rows.some((r: { entity: { eid: string } }) => r.entity.eid == trash))
  })
}

test('graph_query keeps the vocabulary’s guidance for uses', async () => {
  let refused = (app: string, q: string) =>
    admin.tool('graph_query', { app, q }).then(
      () => '',
      (e: Error) => e.message,
    )
  let unknown = await refused(`${other}/shelf`, '.uses')
  ok(unknown.startsWith('graph_query: no component called uses'), unknown)
  ok(unknown.includes('vocab.json'), unknown)
  let property = await refused('yak/platform', '.uses.connection')
  ok(property.includes('a component is no property of another'), property)
  ok(property.includes('.uses&.connection for presence'), property)
})

test('graph_query gives a working rewrite for person.email and qualifies session', async () => {
  let ask = (q: string) => admin.tool('graph_query', { app: 'yak/platform', q })
  let { message } = await throws(
    () => ask(`.person.email=${them.email}&.limit=1`),
    'unknown property: person.email',
  ) as Error
  let corrected = `.person&.email.address=${them.email}&.limit=1`
  ok(message.includes(corrected), message)
  let rows = JSON.parse(await ask(corrected))
  equal(rows.map((r: { entity: { eid: string } }) => r.entity.eid), [
    them.person,
  ])
  let projection = await throws(
    () => ask(`.eid=${them.person}&.fields=person.email`),
    'unknown property: person.email',
  ) as Error
  let retry = /Try q: ("[^"]+")/.exec(projection.message)?.[1]
  ok(retry, projection.message)
  equal(JSON.parse(await ask(JSON.parse(retry!)))[0].email, {
    address: them.email,
  })

  let session = await throws(
    () => ask('.session&.limit=1'),
    '.session is a property',
  ) as Error
  ok(
    session.message.startsWith(
      "graph_query: .session is a component in the space's Operator store",
    ),
  )
  ok(session.message.includes('self: true'))
  ok(session.message.includes("q: '.session'"))
  for (let field of ['support.session', 'tool_refusal.session']) {
    let corrected = `.${field}&.limit=1`
    ok(session.message.includes(corrected), session.message)
    ok(Array.isArray(JSON.parse(await ask(corrected))))
  }
})

test('graph_query distinguishes open file drafts from typed drafts', async () => {
  let ask = (q: string) => admin.tool('graph_query', { app: 'yak/platform', q })
  let app = them.eids[`${other}/shelf`]
  let { value } = await owner.answer('app_files', {
    space: other,
    app: 'shelf',
    path: 'draft.txt',
    content: 'still editing',
  })
  let { message } = await throws(
    () => ask(`.draft.app=${app}&.limit=5`),
    '.app_draft.app',
  ) as Error
  let retry = /Try q: ("[^"]+")/.exec(message)?.[1]
  ok(retry, message)
  let rows = JSON.parse(await ask(JSON.parse(retry!)))
  ok(
    rows.some((row: { entity: { eid: string } }) =>
      row.entity.eid == value?.draft
    ),
  )
})

test('graph_query rewrites the guessed subject of a detected face', async () => {
  let at = { space, app: 'faces' }
  await owner.tool('app_new', {
    blank: true,
    space,
    slug: at.app,
    title: 'Faces',
  })
  await owner.tool('app_files', {
    ...at,
    path: 'package.json',
    content: JSON.stringify({ dependencies: { '@yaks/face': 'platform' } }),
  })
  await owner.tool('app_deploy', at)
  let ask = (q: string) => owner.answer('graph_query', { ...at, q })
  let { message } = await throws(
    () => ask(`.face.subject=${them.person}&.limit=5`),
    '.identified.person',
  ) as Error
  let retry = /Try q: ("[^"]+")/.exec(message)?.[1]
  ok(retry, message)
  let q = JSON.parse(retry!)
  ok(q.includes(`.face&.identified.person=${them.person}`), message)
  equal((await ask(q)).rows, [])
})

test('graph_query explains how to scope a query with .in', async () => {
  let { message } = await throws(
    () => owner.tool('graph_query', { app: `${other}/shelf`, q: '.in' }),
    '.in=',
  ) as Error
  let q = `.doc&.in=${other}/shelf`
  ok(message.includes(q), message)
  ok(Array.isArray(JSON.parse(await owner.tool('graph_query', { q }))))
})

test('graph_query says an empty .in= needs an app, and shows one', async () => {
  let { message } = await throws(
    () => owner.tool('graph_query', { q: '.doc&.in=' }),
    '.in= needs an app',
  ) as Error
  ok(message.includes('.doc&.in='), message)
})

test('graph_query suggests one presence check for a repeated component', async () => {
  let ask = (q: string) => admin.tool('graph_query', { q })
  let { message } = await throws(
    () => ask('.effect.effect&.count&.in=yak/platform'),
    'unknown property: effect.effect',
  ) as Error
  let q = '.effect&.count&.in=yak/platform'
  ok(message.includes(`Try q: "${q}"`), message)
  ok(!message.includes('.effect&.effect'), message)
  ok(Number.isInteger(JSON.parse(await ask(q)).count))
})

let shelf = `${other}/shelf`
let alias = 'recipe:lemon-cakes'
let recipeDoc = { title: 'Lemon cakes' }
let [recipe] = (await owner.answer('graph_apply', {
  app: shelf,
  bundles: [{
    entity: { eid: '$recipe' },
    alias: { name: alias },
    doc: recipeDoc,
  }],
})).rows

test('graph_query returns a runnable correction for a misspelled projected property', async () => {
  let ask = (q: string) => owner.answer('graph_query', { app: shelf, q })
  let { message } = await throws(
    () => ask(`.eid=${recipe.entity.eid}&.fields=doc.titel`),
    'unknown property: doc.titel',
  ) as Error
  let retry = /Try q: ("[^"]+")/.exec(message)?.[1]
  ok(retry, message)
  equal((await ask(JSON.parse(retry!))).rows.map((row) => row.doc), [
    recipeDoc,
  ])
})

test('graph_query reads a standalone handle within its app and filters', async () => {
  let eid = recipe.entity.eid
  let handle = short(eid)
  for (
    let [q, app] of [[handle, undefined], [handle, shelf], [
      handle.slice(1),
      shelf,
    ], [
      `${handle} .in=${shelf}`,
      undefined,
    ], [
      `${handle} .doc`,
      shelf,
    ], [
      `#${eid}`,
      shelf,
    ], [
      `#${eid} .in=${shelf}`,
      undefined,
    ]]
  ) {
    let { rows } = await owner.answer('graph_query', {
      app,
      q,
      fields: 'doc.title',
    })
    equal(rows.map((row) => [row.entity.eid, row.doc]), [[eid, recipeDoc]])
  }
  for (let args of [{ filters: ['!doc'] }, { app: `${other}/recipes` }]) {
    let { rows } = await owner.answer('graph_query', {
      app: shelf,
      q: handle,
      ...args,
    })
    equal(rows, [])
  }
})

test('graph_query reads an entity by its alias', async () => {
  let ask = (q: string) => owner.answer('graph_query', { app: shelf, q })
  equal((await ask(`.entity.eid=${alias}`)).rows.map((r) => r.entity.eid), [
    recipe.entity.eid,
  ])
})

test('app tools share short ids for live and trashed apps', async () => {
  let app = short(them.eids[`${other}/shelf`])
  let bare = app.slice(1)
  await owner.tool('app_files', { app, op: 'list' })
  await throws(
    () => owner.tool('app_delete', { space, app: bare }),
    `no app ${bare} in ${space}`,
  )
  let deleted = await owner.tool('app_delete', { space: other, app: bare })
  ok(deleted.includes(them.eids[`${other}/shelf`]), deleted)
  let restored = await owner.tool('app_restore', { app: bare })
  ok(restored.includes(`${other}/shelf is back`), restored)
})

test('app_files supplies a qualified name when the app is in another space', async () => {
  let { message } = await throws(
    () => owner.tool('app_files', { space, app: 'shelf', op: 'list' }),
    `no app shelf in ${space}`,
  ) as Error
  ok(message.includes(`${other}/shelf`), message)
  ok(message.includes(JSON.stringify({ space: other, app: 'shelf' })), message)
  await owner.tool('app_files', { app: `${other}/shelf`, op: 'list' })
})

test('app_deploy names the space that holds the requested slug', async () => {
  let { message } = await throws(
    () => owner.tool('app_deploy', { space, app: 'shelf' }),
    `The app is in ${other}/shelf.`,
  ) as Error
  ok(message.includes(JSON.stringify({ space: other, app: 'shelf' })), message)
})

test('first-deploy advice contains callable arguments and respects space access', async () => {
  let app = 'shelf'
  let refusal = await throws(
    () => editor.tool('app_files', { space, app, op: 'list' }),
    'No other space you can use for this call has that slug.',
  ) as Error
  ok(!refusal.message.includes(other), refusal.message)
  let [, create, release] = refusal.message.match(
    /app_new (\{[^\n]+?\}).*app_deploy (\{[^\n]+?\})/,
  ) ?? []
  ok(create && release, refusal.message)
  // This probe has no compiler; use the plain HTML starter.
  await editor.tool('app_new', { ...JSON.parse(create), blank: true })
  let deployed = await editor.answer('app_deploy', JSON.parse(release))
  equal(deployed.value?.version, 1)
})

test('app_files accepts a renamed app’s former slug', async () => {
  await owner.tool('app_set', { space: other, app: 'shell', slug: 'cabinet' })
  let path = 'renamed.txt'
  let content = 'Written through the former slug'
  let wrote = await owner.answer('app_files', {
    space: other,
    app: 'shell',
    path,
    content,
  })
  let current = await owner.answer('app_files', {
    space: other,
    app: 'cabinet',
    op: 'read',
    path,
    draft: wrote.value?.draft,
  })
  equal(current.value?.content, content)
})

test('app_files names the home app when a caller guesses site from its root URL', async () => {
  await owner.tool('app_set', { space: other, app: 'recipes', home: true })
  let { message } = await throws(
    () => owner.tool('app_files', { app: `${other}/site`, op: 'list' }),
    `no app site in ${other}`,
  ) as Error
  ok(message.includes(`root URL is ${other}/recipes.`), message)
  await owner.tool('app_files', { app: `${other}/recipes`, op: 'list' })
})
