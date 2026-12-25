// The connector's graph tools through the whole kernel (probe.ts `kernel`):
// what they read, show and refuse.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { handle, secretEids } from '@yaks/secrets'
import {
  connector,
  kernel,
  meta,
  owned,
  seed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { minted } from './mcp-probe.ts'
import { type Bundle, type Comp } from '@yaks/graph'
import { short } from '@yaks/id'
import { everyPage } from '@yaks/query/paged'
import { commandRef } from '@yaks/tools/errors'
import { Ajv } from 'ajv'

let k = await kernel()

// One app the reading cases share, which they only read: three recipes, a
// kind its vocab.json names, and an actor.
let chef = await k.account()
let cook = connector(k, chef.cookie)
let pantry = `${
  /https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(
    await cook.tool('app_new', {
      blank: true,
      slug: 'recipes',
      title: 'Recipes',
    }),
  )![1]
}/recipes`
await cook.tool('app_files', {
  app: 'recipes',
  files: [{
    path: 'vocab.json',
    content: JSON.stringify({
      ...JSON.parse(
        vocabFile({ recipe: { cuisine: txt }, actor: { name: txt } }),
      ),
      kinds: { dish: { is: ['recipe'] }, actor: { is: ['actor'] } },
    }),
  }],
})
await cook.tool('app_deploy', { app: 'recipes' })
let cooked = await cook.tool('graph_apply', {
  app: 'recipes',
  entities: [
    ...['thai', 'thai', 'greek'].map((cuisine, i) => ({
      entity: { eid: `$r${i}` },
      recipe: { cuisine },
    })),
    {
      entity: { eid: '$root' },
      actor: { name: 'Root actor' },
      doc: { title: 'Root actor' },
    },
  ],
})
let greek = minted(cooked, '$r2'), root = minted(cooked, '$root')
let asked = async (filter: string, app?: string) =>
  JSON.parse(
    await cook.tool('graph_query', { filter, ...(app ? { app } : {}) }),
  )

test('the directory exposes effects for reads and keeps their state server-owned', async () => {
  let app = 'yak/platform'
  let admin = connector(k, k.owner.cookie)
  let schema = await admin.call('tools/call', {
    name: 'graph_schema',
    arguments: { app, component: 'effect' },
  })
  let effect = schema.structuredContent.$defs.effect
  assertEquals(effect.wire, false)
  assertEquals(effect.properties.state.stamped, true)
  assertEquals(effect.examples, undefined)

  let eid = crypto.randomUUID()
  await k.dir.stamp({
    entities: [{
      entity: { eid },
      effect: { handler: 'unhandled_fixture', state: 'failed' },
    }],
  })
  await assertRejects(
    () => meta(k).apply([{ entity: { eid }, effect: { state: 'pending' } }]),
    Error,
    'Leave effect out of the patch',
  )
  await meta(k).apply([{ entity: { eid }, effect: null }])
  let [row] = await meta(k).query(`.entity.eid=${eid} .fields=effect.state`)
  assertEquals((row.effect as Comp | undefined)?.state, 'failed')
})

// A client holds every answer to the output schema its tool is listed with
// and refuses the whole answer when one row does not fit. Every row here says
// its `kind`, so the reads answered rows a client refused (`kind must be
// object,null`) until the listing declared it (agent.ts `ROWS`).
test('the reads answer rows that fit the schema their tools are listed with', async () => {
  let [owner, agent, at, eid] = [chef, cook, pantry, root]
  let ajv = new Ajv({ strict: false })
  let { tools } = await agent.call('tools/list', {})
  // A read answers the row, which says its kind; a search answers which
  // entity, and its hit.
  let held = async (
    name: string,
    args: Record<string, unknown>,
    said = (row: Bundle) => row?.kind,
    want: unknown = 'actor',
  ) => {
    let fits = ajv.compile(
      tools.find((t: { name: string }) => t.name == name).outputSchema,
    )
    let out = await agent.call('tools/call', { name, arguments: args })
    assertEquals(said(out.structuredContent.result[0]), want, name)
    assert(fits(out.structuredContent), JSON.stringify(fits.errors))
  }
  let readNamed = async (cookie: string, args: Record<string, unknown>) => {
    let r = await k.at('yaks.app', '/mcp', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'graph_query', arguments: args },
      }),
    })
    assertEquals(r.status, 200)
    let result = (await r.json()).result
    assertEquals(result.isError, undefined, JSON.stringify(result))
    assertStringIncludes(r.headers.get('server-timing')!, 'hops;dur=2,')
    assertEquals(
      result.structuredContent.result[0]?.actor?.name,
      'Root actor',
    )
  }
  let space = at.split('/')[0]
  for (
    let args of [
      { q: `.actor&.in=${at}` },
      { query: '.actor', app: 'recipes', space },
      { q: '.actor', filters: [`.in=${at}`] },
      { q: '.actor&.in=recipes' },
    ]
  ) await readNamed(owner.cookie, args)
  await held('graph_query', { q: `.actor&.in=${at}` })
  await held('graph_query', { q: '.actor' })
  await held(
    'graph_query',
    { q: '.actor', fields: 'actor', app: at },
    (row) => row.actor,
    { name: 'Root actor' },
  )
  await held('graph_show', { ids: [eid] })
  await held('search', { words: 'Root' }, (row) => row?.entity.eid, eid)
  await readNamed(k.owner.cookie, { q: `.actor&.in=${at}` })
  let outsider = connector(k, (await k.account()).cookie)
  await assertRejects(
    () => outsider.tool('graph_query', { q: `.actor&.in=${at}` }),
    Error,
    'not a member',
  )
  let admin = connector(k, k.owner.cookie)
  let directory = await admin.call('tools/call', {
    name: 'graph_query',
    arguments: {
      app: 'yak/platform',
      q: '.space.test=false&.limit=1&.fields=space.slug,space.test',
    },
  })
  let row = directory.structuredContent.result[0]
  assertEquals(typeof row.space, 'object')
  assert(row.space.slug)
  assertEquals(row.space.test, false)
  let schema = await admin.call('tools/call', {
    name: 'graph_schema',
    arguments: { app: 'yak/platform', component: 'space' },
  })
  assertEquals(
    schema.structuredContent.$defs.space.properties.test.type,
    'boolean',
  )
  await assertRejects(
    () =>
      outsider.tool('graph_schema', {
        app: 'yak/platform',
        component: 'space',
      }),
    Error,
    'not a member',
  )
  let refused = await assertRejects(
    () =>
      admin.tool('graph_query', {
        app: 'yak/platform',
        q: '.operator_request',
      }),
    Error,
    "the space's Operator store",
  )
  assertStringIncludes(refused.message, 'self: true')
  assertStringIncludes(
    refused.message,
    "yak admin query yak '.operator_request' --operator",
  )
})

// A tool naming one app is admitted from one directory snapshot, and what its
// answer says about the space stands on it too (tool.ts `entered`, agent.ts
// `answered`). Beside it, app_files reads the app's deploys and app_errors
// the app's own store.
test('a tool that names one app reads the directory once', async () => {
  let { cookie } = await k.account()
  let made = await connector(k, cookie).tool('app_new', {
    slug: 'once',
    title: 'Once',
    blank: true,
  })
  let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(made)![1]
  let hops = async (name: string, args: Record<string, unknown>) => {
    let r = await k.at('yaks.app', '/mcp', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { app: 'once', ...args } },
      }),
    })
    assertEquals((await r.json()).result.isError, undefined, name)
    return /hops;dur=(\d+)/.exec(r.headers.get('server-timing')!)?.[1]
  }
  // Named by its space, or by the app alone among the caller's spaces.
  assertEquals(
    [
      await hops('app_files', { space, op: 'list' }),
      await hops('app_errors', { space }),
      await hops('app_versions', { space }),
      await hops('app_files', { op: 'list' }),
      await hops('app_errors', {}),
      await hops('app_versions', {}),
      await hops('app_errors', { app: `${space}/once` }),
    ],
    ['2', '3', '2', '2', '3', '2', '3'],
  )
})

// A person's whole listing is one question (tools.ts `app_list`): their
// seats, every app across them, who is in the spaces they own and what to
// call those people come from one directory snapshot (directory.ts
// `listing`), whichever space or app it names.
test('app_list reads the directory once', async () => {
  let { cookie } = await k.account()
  let agent = connector(k, cookie)
  let made = await agent.tool('app_new', {
    blank: true,
    slug: 'listed',
    title: 'Listed',
  })
  let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(made)![1]
  let grant = await agent.tool('grant', { space, hours: 1 })
  let bearer = `Bearer ${/yak login (\S+)/.exec(grant)![1]}`
  let hops = async (
    args: Record<string, unknown>,
    auth: Record<string, string> = { cookie },
  ) => {
    let r = await k.at('yaks.app', '/mcp', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'app_list', arguments: args },
      }),
    })
    let { result } = await r.json()
    assertEquals(result.isError, undefined, JSON.stringify(result))
    assertStringIncludes(result.content[0].text, 'Listed')
    return /hops;dur=(\d+)/.exec(r.headers.get('server-timing')!)?.[1]
  }
  // A grant narrowed to one space, as an Operator's step is, learns its
  // seats there first and asks the rest in one read over them.
  let narrow = { authorization: bearer }
  assertEquals(
    [
      await hops({}),
      await hops({ space }),
      await hops({ app: 'listed' }),
      await hops({}, narrow),
      await hops({ space }, narrow),
    ],
    ['1', '1', '1', '2', '2'],
  )
})

test('an app-only editor writes the same rows from MCP and the app page', async () => {
  let space = unique('share')
  let owner = await seed(k, [{
    slug: space,
    apps: ['edit', 'view', 'other'],
  }])
  let guest = await k.account()
  let agent = connector(k, guest.cookie, undefined, '/mcp/claude')
  let host = connector(k, owner.cookie, undefined, '/mcp/claude')
  let at = { space, app: 'edit' }
  let grants = [crypto.randomUUID(), crypto.randomUUID()]
  await meta(k).apply(
    (['editor', 'viewer'] as const).map((access, i) => ({
      entity: { eid: grants[i] },
      grant: {
        app: owner.eids[`${space}/${i ? 'view' : 'edit'}`],
        person: guest.person,
        access,
      },
    })),
  )
  await host.tool('app_files', {
    ...at,
    files: [
      { path: 'vocab.json', content: vocabFile({ note: { text: txt } }) },
      { path: 'NOTES.md', content: 'For the space roster.' },
    ],
  })
  await host.tool('app_deploy', at)
  let init = await agent.call('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'probe', version: '1' },
  })
  assertStringIncludes(init.instructions, `${space}/edit`)
  // The app's notes are read back to whoever owns it, and not to a guest
  // who may edit its rows (prompts.ts `WORK`).
  for (let [person, expected] of [[host, true], [agent, false]] as const) {
    let { messages } = await person.call('prompts/get', {
      name: 'work-on',
      arguments: { app: 'edit' },
    })
    assertEquals(
      messages[0].content.text.includes('For the space roster.'),
      expected,
    )
  }

  let page = (path: string, init?: RequestInit) =>
    k.at(`${space}.yaks.app`, `/edit/api/${path}`, {
      ...init,
      headers: { cookie: guest.cookie, 'content-type': 'application/json' },
    })
  assertEquals((await (await page('who')).json()).role, 'editor')
  let eid = minted(
    await agent.tool('graph_apply', {
      bundles: [{ entity: { eid: '$note' }, note: { text: 'MCP' } }],
    }),
    '$note',
  )
  let bundles = [{ entity: { eid }, note: { text: 'page' } }]
  assertEquals(
    (await page('apply', { method: 'POST', body: JSON.stringify(bundles) }))
      .status,
    200,
  )
  let read = await agent.answer('graph_query', { ...at, q: '.note' })
  assertEquals(read.rows.map((row) => row.note), [{ text: 'page' }])
  await agent.tool('graph_apply', { app: 'edit', bundles })
  await agent.tool('graph_apply', { space, bundles })

  let refused = (name: string, args: Record<string, unknown>) =>
    assertRejects(() => agent.tool(name, args), Error, space)
  let shared = [{ entity: { eid: '$doc' }, doc: { title: 'Shared row' } }]
  for (let app of ['view', 'other']) {
    await refused('graph_apply', { space, app, bundles: shared })
  }
  await refused('graph_apply', {
    bundles: [{ ...shared[0], $app: `${space}/other` }],
  })
  await refused('app_deploy', at)

  await agent.tool('graph_apply', {
    ...at,
    bundles: [{ entity: { eid }, $delete: true }],
  })
  let groups = async (who = host) =>
    (await who.answer('graph_trash', { ids: [eid] })).value as unknown as {
      id: string
      bundles: Bundle[]
    }[]
  let [trashed] = await groups(agent)
  let saved = trashed.bundles.find((row) => row.entity.eid == eid)!
  assert(saved.created)
  assert(saved.authorship)
  let restored = async () => {
    let [row] = (await host.answer('graph_query', {
      ...at,
      q: `.eid=${eid} .note ?created ?authorship`,
    })).rows
    assertEquals(row?.note, { text: 'page' })
    let { by, ...stamp } = row.created as Comp
    assertEquals(
      { ...stamp, by: (by as { eid?: string })?.eid ?? by },
      saved.created,
    )
    assertEquals(row.authorship, saved.authorship)
  }
  await host.tool('graph_restore', { id: trashed.id })
  await restored()
  let remove = () =>
    host.tool('graph_apply', {
      ...at,
      bundles: [{ entity: { eid }, $delete: true }],
    })
  let other = minted(
    await host.tool('graph_apply', {
      ...at,
      bundles: [{ entity: { eid: '$shared' }, doc: { title: 'Shared only' } }],
    }),
    '$shared',
  )
  await remove()
  await host.tool('graph_apply', {
    ...at,
    bundles: [{ entity: { eid: other }, $delete: true }],
  })
  await agent.tool('graph_restore', { ids: [eid, other] })
  await restored()
  assertEquals(
    (await host.answer('graph_query', {
      ...at,
      q: `.eid=${other} .doc`,
    })).rows[0]?.doc,
    { title: 'Shared only' },
  )
  await remove()
  let [latest] = await groups()
  let outsider = connector(
    k,
    (await k.account()).cookie,
    undefined,
    '/mcp/claude',
  )
  assertEquals(await groups(outsider), [])
  await assertRejects(
    () => outsider.tool('graph_restore', { id: latest.id }),
    Error,
    'No deletion matches',
  )

  await meta(k).apply([{
    entity: { eid: grants[0] },
    grant: { access: 'viewer' },
  }])
  assertEquals((await (await page('who')).json()).role, 'viewer')
  await refused('graph_apply', { ...at, bundles })
  await refused('graph_apply', { bundles })
  assertEquals(await groups(agent), [])
  for (let args of [{ id: latest.id }, { ids: [eid] }]) {
    await assertRejects(
      () => agent.tool('graph_restore', args),
      Error,
      'No deletion matches',
    )
  }
  assertEquals(
    (await host.answer('graph_query', { ...at, q: '.note' })).rows,
    [],
  )
})

test('app_list on another space offers the spaces the caller can list', async () => {
  let { cookie, person, name: home } = await k.account()
  let [first, second, elsewhere] = ['list-a', 'list-b', 'list-other'].map(
    unique,
  )
  await owned(k, person, first)
  await owned(k, person, second)
  await owned(k, k.owner.person, elsewhere)
  let agent = connector(k, cookie)
  let error = await assertRejects(
    () => agent.tool('app_list', { space: elsewhere }),
    Error,
    `not a member of ${elsewhere}`,
  )
  assertStringIncludes(
    error.message,
    `Your spaces are ${first}, ${second}, ${home}.`,
  )
  assertStringIncludes(
    await agent.tool('app_list', { space: second }),
    second,
  )
})

test('result_query carries the kept result refusal through the connector', async () => {
  let owner = await k.account()
  let guest = await k.account()
  let space = unique('result'), eid = await owned(k, owner.person, space)
  await meta(k).apply([{
    entity: { eid: '$seat' },
    member: { space: eid, person: guest.person, role: 'viewer' },
  }])
  let kept = await k.builder(eid).fetch(
    new Request('https://builder/result/keep', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-space-eid': eid,
        'x-yak-kernel': '1',
      },
      body: JSON.stringify({
        value: { count: 7, names: ['a.b', 'axb'] },
        reader: owner.person,
      }),
    }),
  )
  assertEquals(kept.status, 200)
  let { id } = await kept.json()
  let args = { space, id, query: '.count' }
  let caller = connector(k, owner.cookie), other = connector(k, guest.cookie)
  let answer = await caller.call('tools/call', {
    name: 'result_query',
    arguments: args,
  })
  assertEquals(answer.structuredContent, { values: [7] })
  await assertRejects(
    () =>
      caller.tool('result_query', {
        ...args,
        query: '.names | map(select(test("[")))',
      }),
    Error,
    'Input root is an object with keys ["count","names"]',
  )
  let lowercase = await assertRejects(
    () => caller.tool('result_query', { ...args, query: 'ascii_downcase' }),
    Error,
    'Select a string field',
  )
  let retry =
    /retry with the same id and (\{[^}]+\})/.exec(lowercase.message)![1]
  let retried = await caller.call('tools/call', {
    name: 'result_query',
    arguments: { ...args, ...JSON.parse(retry) },
  })
  assertEquals(retried.structuredContent, { values: ['a.b', 'axb'] })
  for (
    let query of [
      String.raw`.names | map(select(test("\.")))`,
      '.names | map(select(test("[.]")))',
    ]
  ) {
    let retried = await caller.call('tools/call', {
      name: 'result_query',
      arguments: { ...args, query },
    })
    assertEquals(retried.structuredContent, { values: [['a.b']] })
  }
  await assertRejects(
    () => caller.tool('result_query', { ...args, id: crypto.randomUUID() }),
    Error,
    'nor in any other space of yours',
  )
  // Read from the caller's own space, the refusal names where it is kept.
  await assertRejects(
    () => caller.tool('result_query', { id, query: '.count' }),
    Error,
    `it is kept in the space ${space}. Call ${
      commandRef('result_query', { space, id, query: '.count' }).text
    }.`,
  )
  await assertRejects(
    () => other.tool('result_query', args),
    Error,
    'Retry from the session that made it',
  )
})

test(
  'a platform secret alias derives before the reach hands it to the store',
  async () => {
    let agent = connector(k, k.owner.cookie)
    let name = 'oauth_client probe-dry-run'
    let said = await agent.tool('graph_apply', {
      app: 'yak/platform',
      check: true,
      entities: [{
        entity: { eid: '$secret' },
        secret: { name, value: handle() },
      }],
    })
    assertEquals(minted(said, '$secret'), secretEids(name)[0])
    assertEquals(
      await meta(k).query(`.secret.name="${name}"`),
      [],
    )
  },
)

test(
  'graph_apply translates published bundle arguments at the connector',
  async () => {
    let agent = connector(k, (await k.account()).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'notes',
      title: 'Notes',
    })
    for (let key of ['bundles', 'change', 'entities']) {
      let title = `Written through ${key}`
      let said = await agent.tool('graph_apply', {
        app: 'notes',
        [key]: [{ entity: { eid: '$note' }, doc: { title } }],
      })
      let eid = minted(said, '$note')
      let [row] = JSON.parse(
        await agent.tool('graph_query', {
          app: 'notes',
          q: `.entity.eid=${eid}&.doc`,
        }),
      )
      assertEquals(row.doc.title, title)
    }
  },
  { tags: ['published-arguments'] },
)

// The graph tools take the space and app nearly every other tool takes, and
// graph_show one id as well as several, rather than refusing what a caller
// carried over from app_files.
test('graph_show and graph_apply take the space and app other tools take', async () => {
  let person = await k.account()
  let agent = connector(k, person.cookie)
  let made = await agent.tool('app_new', {
    blank: true,
    slug: 'notes',
    title: 'Notes',
  })
  let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(made)![1]
  await agent.tool('graph_apply', {
    bundles: [{ entity: { eid: '$body' }, content: { body: 'Stored' } }],
  })
  let [row] = JSON.parse(await agent.tool('graph_query', { q: '.content' }))
  assertEquals(row.content.body, 'Stored')
  let eid = minted(
    await agent.tool('graph_apply', {
      bundles: [{ entity: { eid: '$note' }, doc: { title: 'Kept' } }],
    }),
    '$note',
  )
  let shown = async (args: Record<string, unknown>) =>
    JSON.parse(await agent.tool('graph_show', args))[0].doc.title
  assertEquals(
    await Promise.all([
      shown({ ids: [eid], space }),
      shown({ ids: [eid], space, app: 'notes' }),
      shown({ id: eid }),
      shown({ id: short(eid) }),
      shown({ id: short(eid).slice(1) }),
    ]),
    ['Kept', 'Kept', 'Kept', 'Kept', 'Kept'],
  )
  let other = unique('another')
  await owned(k, person.person, other)
  await agent.tool('app_new', {
    blank: true,
    space: other,
    slug: 'notes',
    title: 'Notes',
  })

  let added = async (title: string, args: Record<string, unknown> = {}) =>
    minted(
      await agent.tool('graph_apply', {
        q: `$new .doc.title="${title}"`,
        ...args,
      }),
      '$new',
    )
  let titles = async (at: string) =>
    (JSON.parse(await agent.tool('graph_query', { app: at, q: '.doc' })) as {
      doc: { title: string }
    }[]).map((r) => r.doc.title).sort()
  await added('Personal')
  let existing = await added('Space', { space: other })
  await added('Qualified', { app: `${other}/notes` })
  await agent.tool('graph_apply', {
    edits: [{ id: existing, set: { 'doc.title': 'Existing home' } }],
  })
  await agent.tool('graph_apply', {
    edits: [{ id: eid, set: { 'doc.title': 'Explicit' } }],
    space,
    app: 'notes',
  })
  assertEquals(await titles(`${space}/notes`), ['Explicit', 'Personal'])
  assertEquals(await titles(`${other}/notes`), ['Existing home', 'Qualified'])

  await agent.tool('app_new', {
    blank: true,
    space,
    slug: 'extra',
    title: 'Extra',
  })
  await assertRejects(
    () => added('Ambiguous', { space }),
    Error,
    'which app should doc go in?',
  )
  assertEquals(await titles(`${space}/notes`), ['Explicit', 'Personal'])
  assertEquals(await titles(`${space}/extra`), [])
  assertEquals(await titles(`${other}/notes`), ['Existing home', 'Qualified'])
})

// What callers write to graph_show: ids joined by commas, an app named among
// the ids as a query names it, and an id the platform directory holds, which
// is said to be there with the call that reads it (T-4159).
test('graph_show reads ids joined by commas, in=<app> and the directory', async () => {
  let person = await k.account()
  let agent = connector(k, person.cookie)
  let made = await agent.tool('app_new', {
    blank: true,
    slug: 'notes',
    title: 'Notes',
  })
  let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(made)![1]
  let note = async (title: string) =>
    minted(
      await agent.tool('graph_apply', {
        app: 'notes',
        bundles: [{ entity: { eid: '$note' }, doc: { title } }],
      }),
      '$note',
    )
  let [a, b] = [await note('A'), await note('B')]
  let titles = async (args: Record<string, unknown>) =>
    (JSON.parse(await agent.tool('graph_show', args)) as Bundle[])
      .map((r) =>
        (r.doc as { title?: string } | undefined)?.title ?? r.entity.eid
      )
      .sort()
  for (
    let args of [
      { id: `${a},${short(b)}` },
      { ids: [a, b, `in=${space}/notes`] },
      { ids: `${a},${b},.in=notes` },
    ]
  ) assertEquals(await titles(args), ['A', 'B'], JSON.stringify(args))

  let missing = ['T-999991', 'A name with spaces']
  for (let scope of [{}, { app: 'notes' }]) {
    let empty = await agent.call('tools/call', {
      name: 'graph_show',
      arguments: { ids: missing, ...scope },
    })
    assert(!empty.isError)
    let partial = await agent.call('tools/call', {
      name: 'graph_show',
      arguments: { ids: [missing[0], a, missing[1]], ...scope },
    })
    assert(!partial.isError)
    let [found] = JSON.parse(partial.content[0].text) as Bundle[]
    assertEquals(found.entity.eid, a)
    let body = partial.content.at(-1).text
    for (let id of missing) {
      assert(empty.content.at(-1).text.includes(id))
      assert(body.includes(id))
    }
    assert(!body.includes(a))
  }

  let admin = connector(k, k.owner.cookie)
  let [dir] = JSON.parse(
    await admin.tool('graph_query', {
      app: 'yak/platform',
      q: '.space .limit=1',
    }),
  ) as Bundle[]
  let eid = dir.entity.eid
  for (
    let args of [
      { ids: [eid, 'in=yak/platform'] },
      { id: eid, app: 'yak/platform' },
    ]
  ) {
    let [row] = JSON.parse(await admin.tool('graph_show', args)) as Bundle[]
    assertEquals(row.entity.eid, eid, JSON.stringify(args))
  }
  let other = short(eid)
  assertEquals(
    (JSON.parse(await admin.tool('graph_show', { id: other })) as Bundle[])[0]
      .entity.eid,
    eid,
  )
  let hidden = await agent.call('tools/call', {
    name: 'graph_show',
    arguments: { id: other },
  })
  assert(!hidden.isError)
  assert(hidden.content.at(-1).text.includes(other))
  assert(!hidden.content.at(-1).text.includes('yak/platform'))
})

test('graph_show accepts a bare hex handle when it names one entity', async () => {
  let agent = connector(k, (await k.account()).cookie)
  let app = 'notes'
  await agent.tool('app_new', { blank: true, slug: app, title: 'Notes' })
  let first = '01aba85c-56aa-44aa-aaaa-aaaaaaaaaaaa'
  let second = '01aba85c-56bb-44bb-bbbb-bbbbbbbbbbbb'
  let numeric = '01234567-89aa-44aa-aaaa-aaaaaaaaaaaa'
  let save = (eid: string, title: string, alias?: string) =>
    agent.tool('graph_apply', {
      app,
      bundles: [{
        entity: { eid },
        doc: { title },
        ...(alias ? { alias: { name: alias } } : {}),
      }],
    })
  let show = async (...ids: string[]) =>
    (JSON.parse(await agent.tool('graph_show', { ids })) as Bundle[])
      .map((b) => b.entity.eid)
  await save(first, 'First')
  await save(numeric, 'Digits')
  assertEquals(await show('01ABA85C56', '0123456789', first), [
    first,
    numeric,
  ])
  await save(second, 'Second')
  await assertRejects(() => show('01aba85c56'), Error, 'names 2 entities')
  assertEquals(await show('01aba85c56bb'), [second])
  await save(numeric, '01aba85c56')
  assertEquals(await show('01aba85c56'), [numeric])
  await save(second, 'Second', '0123456789')
  assertEquals(await show('0123456789'), [second])
})

test('graph_apply adds and drops app edges through links', async () => {
  let agent = connector(k, (await k.account()).cookie)
  let app = 'notes'
  await agent.tool('app_new', { blank: true, slug: app, title: 'Notes' })
  let linked = (from: string, to: string, drop = false) =>
    agent.tool('graph_apply', {
      app,
      links: [{ from, to, relation: 'referenced', ord: 2, drop }],
    })
  let wrote = await agent.tool('graph_apply', {
    app,
    edits: [
      { id: '$from', set: { 'doc.title': 'Source' } },
      { id: '$to', set: { 'doc.title': 'Target' } },
    ],
    links: [{ from: '$from', to: '$to', relation: 'referenced', ord: 2 }],
  })
  let from = minted(wrote, '$from')
  let to = minted(wrote, '$to')
  let rows = async () =>
    JSON.parse(
      await agent.tool('graph_query', { app, q: '.referenced&.edge' }),
    ) as Bundle[]
  let [edge] = await rows()
  assertEquals(edge.edge, { from, to, ord: 2 })
  await linked(short(from).slice(1), to)
  assertEquals((await rows()).map((b) => b.entity.eid), [edge.entity.eid])
  await assertRejects(
    () =>
      agent.tool('graph_apply', {
        app,
        links: [{ from, to, relation: 'doc', drop: true }],
      }),
    Error,
    'declares no relation',
  )
  await linked(from, to, true)
  assertEquals(await rows(), [])
})

// A reduction asks about the selection, not its members, and is answered with
// its value, as `/query` answers it — one app's or the whole reach's.
test('graph_query answers a count and a tally as their value', async () => {
  assertEquals(await asked('.recipe&.count', 'recipes'), { count: 3 })
  assertEquals(await asked('.recipe&.tally=recipe.cuisine', 'recipes'), {
    tally: { greek: 1, thai: 2 },
  })
  assertEquals(await asked('.recipe&.count'), { count: 3 })
})

// What an agent writes for the thing it means is read as that thing: a kind
// an app's vocab.json names, the eid alone, and a component as a bundle
// writes it.
test('graph_query and graph_schema read the forms agents write', async () => {
  assertEquals(await asked('.dish&.count'), { count: 3 })
  assertEquals(await asked('.recipe{cuisine="thai"}&.count'), { count: 2 })
  assertEquals(await asked(`.eid=${greek}&.count`), { count: 1 })
  assertStringIncludes(
    await cook.tool('graph_schema', { component: 'dish' }),
    '# dish (kind)',
  )
})

test('an answer the read budget cut says where it stopped, and reads on to every row', async () => {
  let slug = unique('wide')
  await cook.tool('app_new', { blank: true, slug, title: 'Wide' })
  await cook.tool('app_files', {
    app: slug,
    files: [{
      path: 'vocab.json',
      content: vocabFile({ scan: { text: txt } }),
    }],
  })
  await cook.tool('app_deploy', { app: slug })
  let text = 'w'.repeat(1_000_000)
  for (let i = 0; i < 4; i++) {
    await cook.tool('graph_apply', {
      app: slug,
      entities: Array.from({ length: 4 }, (_, n) => ({
        entity: { eid: `$s${n}` },
        scan: { text },
      })),
    })
  }
  let read = async (q: string): Promise<Bundle[]> => {
    let out = await cook.call('tools/call', {
      name: 'graph_query',
      arguments: { app: slug, q },
    })
    return out.structuredContent.result
  }
  let q = '.scan .limit=1000'
  let cut = await read(q)
  let said = cut.at(-1)!
  assertEquals(said.entity.eid, '$said')
  assert(cut.length < 17)
  assertEquals(
    (said as { $page?: unknown }).$page,
    { after: cut.at(-2)!.entity.eid, left: 1001 - cut.length },
  )
  let every = await everyPage(read, q)
  assertEquals(every.length, 16)
  assertEquals(new Set(every.map((b) => b.entity.eid)).size, 16)
})
