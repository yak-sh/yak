// The connector through the whole kernel (probe.ts `kernel`), by subject.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { handle, secretEids } from '@yaks/secrets'
import {
  client,
  connector,
  fresh,
  kernel,
  meta,
  num,
  onPlus,
  owned,
  seed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { FREE } from '@yaks/platform/plans'
import { monthOf } from '@yaks/platform/meter'
import type { Listed } from './tools.ts'
import { minted } from './mcp-probe.ts'
import { type Bundle, type Comp, token } from '@yaks/graph'
import { short } from '@yaks/id'
import { Ajv } from 'ajv'
import type { Hit } from '@yaks/graph/hit'
import { declarationOf, keepDeclaration } from './declaration.ts'
import type { Env } from './env.ts'
import { vocabFacets } from './load.ts'

test('the directory exposes effects for reads and keeps their state server-owned', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

// A client holds every answer to the output schema its tool is listed with
// and refuses the whole answer when one row does not fit. Every row here says
// its `kind`, so the reads answered rows a client refused (`kind must be
// object,null`) until the listing declared it (agent.ts `ROWS`).
test('the reads answer rows that fit the schema their tools are listed with', async () => {
  let k = await kernel()
  try {
    let owner = await k.account()
    let agent = connector(k, owner.cookie)
    let made = await agent.tool('app_new', {
      blank: true,
      slug: 'merge',
      title: 'Merge',
    })
    let at = `${/https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(made)![1]}/merge`
    await agent.tool('app_files', {
      app: 'merge',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ actor: { name: txt } }),
    })
    await agent.tool('app_deploy', { app: 'merge' })
    let eid = minted(
      await agent.tool('graph_apply', {
        app: 'merge',
        entities: [{
          entity: { eid: '$root' },
          actor: { name: 'Root actor' },
          doc: { title: 'Root actor' },
        }],
      }),
      '$root',
    )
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
        { query: '.actor', app: 'merge', space },
        { q: '.actor', filters: [`.in=${at}`] },
        { q: '.actor&.in=merge' },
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
  } finally {
    await k.stop()
  }
})

// A tool naming one app is admitted from one directory snapshot, and what its
// answer says about the space stands on it too (tool.ts `entered`, agent.ts
// `answered`). Beside it, app_files reads the app's deploys and app_errors
// the app's own store.
test('a tool that names one app reads the directory once', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

// A person's whole listing is one question (tools.ts `app_list`): their
// seats, every app across them, who is in the spaces they own and what to
// call those people come from one directory snapshot (directory.ts
// `listing`), whichever space or app it names.
test('app_list reads the directory once', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

test('an app-only editor writes the same rows from MCP and the app page', async () => {
  let k = await kernel()
  try {
    let space = unique('share')
    let owner = await seed(k, [{
      slug: space,
      apps: ['edit', 'view', 'other'],
    }])
    let guest = await k.account()
    let agent = connector(k, guest.cookie)
    let host = connector(k, owner.cookie)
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
    assertStringIncludes(await agent.tool('graph_trash', { ids: [eid] }), eid)

    await meta(k).apply([{
      entity: { eid: grants[0] },
      grant: { access: 'viewer' },
    }])
    assertEquals((await (await page('who')).json()).role, 'viewer')
    await refused('graph_apply', { ...at, bundles })
    await refused('graph_apply', { bundles })
    assertEquals<unknown>(
      (await agent.answer('graph_trash', { ids: [eid] })).value,
      [],
    )
  } finally {
    await k.stop()
  }
})

test('app_list on another space offers the spaces the caller can list', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

test('result_query carries the kept result refusal through the connector', async () => {
  let k = await kernel()
  try {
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
      `it is kept in the space ${space}. Call result_query with ${
        JSON.stringify({ space, id, query: '.count' })
      }.`,
    )
    await assertRejects(
      () => other.tool('result_query', args),
      Error,
      'Retry from the session that made it',
    )
  } finally {
    await k.stop()
  }
})

test(
  'a platform secret alias derives before the reach hands it to the store',
  async () => {
    let k = await kernel()
    try {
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
    } finally {
      await k.stop()
    }
  },
)

test(
  'graph_apply translates published bundle arguments at the connector',
  async () => {
    let k = await kernel()
    try {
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
    } finally {
      await k.stop()
    }
  },
  { tags: ['published-arguments'] },
)

// The graph tools take the space and app nearly every other tool takes, and
// graph_show one id as well as several, rather than refusing what a caller
// carried over from app_files.
test('graph_show and graph_apply take the space and app other tools take', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

// What callers write to graph_show: ids joined by commas, an app named among
// the ids as a query names it, and an id the platform directory holds, which
// is said to be there with the call that reads it (T-4159).
test('graph_show reads ids joined by commas, in=<app> and the directory', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

test('graph_show accepts a bare hex handle when it names one entity', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

test('graph_apply adds and drops app edges through links', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

// A reduction asks about the selection, not its members, and is answered with
// its value, as `/query` answers it — one app's or the whole reach's.
test('graph_query answers a count and a tally as their value', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'recipes',
      title: 'recipes',
    })
    await agent.tool('app_files', {
      app: 'recipes',
      files: [{
        path: 'vocab.json',
        content: vocabFile({ recipe: { cuisine: txt } }),
      }],
    })
    await agent.tool('app_deploy', { app: 'recipes' })
    await agent.tool('graph_apply', {
      app: 'recipes',
      entities: ['thai', 'thai', 'greek'].map((cuisine, i) => ({
        entity: { eid: `$r${i}` },
        recipe: { cuisine },
      })),
    })
    let said = async (filter: string, app?: string) =>
      JSON.parse(
        await agent.tool('graph_query', { filter, ...(app ? { app } : {}) }),
      )
    assertEquals(await said('.recipe&.count', 'recipes'), { count: 3 })
    assertEquals(await said('.recipe&.tally=recipe.cuisine', 'recipes'), {
      tally: { greek: 1, thai: 2 },
    })
    assertEquals(await said('.recipe&.count'), { count: 3 })
  } finally {
    await k.stop()
  }
})

// What an agent writes for the thing it means is read as that thing: a kind
// an app's vocab.json names, the eid alone, and a component as a bundle
// writes it.
test('graph_query and graph_schema read the forms agents write', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'recipes',
      title: 'recipes',
    })
    await agent.tool('app_files', {
      app: 'recipes',
      files: [{
        path: 'vocab.json',
        content: JSON.stringify({
          ...JSON.parse(vocabFile({ recipe: { cuisine: txt } })),
          kinds: { dish: { is: ['recipe'] } },
        }),
      }],
    })
    await agent.tool('app_deploy', { app: 'recipes' })
    let made = await agent.tool('graph_apply', {
      app: 'recipes',
      entities: ['thai', 'thai', 'greek'].map((cuisine, i) => ({
        entity: { eid: `$r${i}` },
        recipe: { cuisine },
      })),
    })
    let greek = minted(made, '$r2')
    let said = async (filter: string) =>
      JSON.parse(await agent.tool('graph_query', { filter }))
    assertEquals(await said('.dish&.count'), { count: 3 })
    assertEquals(await said('.recipe{cuisine="thai"}&.count'), { count: 2 })
    assertEquals(await said(`.eid=${greek}&.count`), { count: 1 })
    assertStringIncludes(
      await agent.tool('graph_schema', { component: 'dish' }),
      '# dish (kind)',
    )
  } finally {
    await k.stop()
  }
})

// An entity spans apps (T-32699): a read that names no app asks every store
// the caller can reach and answers one bundle per eid — and only the stores
// they can reach.
test('a read with no app composes every app the caller can reach', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    // Two apps of his own, each with a word of its own.
    let made = async (
      who: ReturnType<typeof connector>,
      slug: string,
      comp: string,
      props: Record<string, unknown>,
      access?: string,
    ) => {
      await who.tool('app_new', {
        blank: true,
        slug,
        title: slug,
        ...(access ? { access } : {}),
      })
      await who.tool('app_files', {
        app: slug,
        files: [{
          path: 'vocab.json',
          content: vocabFile({ [comp]: props }),
        }],
      })
      await who.tool('app_deploy', { app: slug })
    }
    await made(agent, 'recipes', 'recipe', { serves: num })
    await made(agent, 'lending', 'loan', { to: txt })

    // One entity, its title and recipe in one app, its loan in the other:
    // the eid is minted by the caller, so it names the same thing in both.
    let cake = crypto.randomUUID()
    await agent.tool('graph_apply', {
      app: 'recipes',
      entities: [{
        entity: { eid: cake },
        doc: { title: 'Lemon cake' },
        recipe: { serves: 4 },
      }],
    })
    let pancakes = minted(
      await agent.tool('graph_apply', {
        app: 'recipes',
        entities: [{
          entity: { eid: '$pancakes' },
          doc: { title: 'Pancakes' },
          recipe: { serves: 2 },
        }],
      }),
      '$pancakes',
    )
    let zester = minted(
      await agent.tool('graph_apply', {
        app: 'lending',
        entities: [
          { entity: { eid: cake }, loan: { to: 'Maya' } },
          {
            entity: { eid: '$zester' },
            doc: { title: 'Lemon zester' },
            loan: { to: 'Bo' },
          },
        ],
      }),
      '$zester',
    )

    // `id=` with no app answers everything known about it, in one bundle,
    // saying which app holds which component.
    let rows = async (filter: string, who = agent, app?: string) =>
      JSON.parse(
        await who.tool('graph_query', { filter, ...(app ? { app } : {}) }),
      ) as {
        kind: string
        entity: { eid: string }
        doc?: { title: string }
        recipe?: { serves: number }
        loan?: { to: string }
        created?: { by: string; at: string }
        _stores?: Record<string, string>
      }[]
    let [bundle] = await rows(`id=${cake}`)
    assertEquals(bundle.doc!.title, 'Lemon cake')
    assertEquals(bundle.recipe!.serves, 4)
    assertEquals(bundle.loan!.to, 'Maya')
    // An app's own word is what the entity IS, and the composition says where
    // each component lives.
    assertEquals(bundle.kind, 'recipe')
    assertMatch(bundle._stores!.recipe, /\/recipes$/)
    assertMatch(bundle._stores!.loan, /\/lending$/)
    let [recipe] = await rows(`id=${cake}&.fields=recipe`)
    assertEquals(recipe.recipe, { serves: 4 })
    assertEquals(recipe.doc, undefined)

    // A filter naming two apps' words is intersected at the door: the cake
    // wears both, the pancakes and the zester wear one each.
    assertEquals(
      (await rows('.recipe&.loan')).map((r) => r.entity.eid),
      [cake],
    )
    // An answer carries the components the filter names and no more, so the
    // title is asked for beside the recipe.
    assertEquals(
      (await rows('.recipe&?doc')).map((r) => r.doc!.title),
      ['Lemon cake', 'Pancakes'],
    )
    assertEquals((await rows('.recipe')).map((r) => r.doc), [
      undefined,
      undefined,
    ])
    // `.recipe&?loan` is the composition asked for by name: every recipe,
    // wearing the lending app's loan where it has one.
    assertEquals(
      (await rows('.recipe&?loan')).map((r) => r.loan?.to),
      ['Maya', undefined],
    )
    // The fan-out answers what a single store answers (C-32800 items 2-4).
    // A request rides anywhere in the line, last included: it asks for a
    // component beside the filter and narrows nothing, so a store that never
    // planted the word answers the same rows without it — which is what the
    // guide's own example asks of the app the person names.
    assertEquals(await rows('.recipe&?loan'), await rows('?loan&.recipe'))
    assertEquals(
      (await rows('.recipe&?loan', agent, 'recipes')).map((r) =>
        r.recipe!.serves
      ),
      [4, 2],
    )
    // And the kind follows the component the filter required, never the
    // clause the caller happened to type first: a recipe is a recipe either
    // way round, exactly as the recipes store alone calls it.
    assertEquals(
      (await rows('?loan&.recipe')).map((r) => r.kind),
      (await rows('.recipe', agent, 'recipes')).map((r) => r.kind),
    )
    // A stamp named in the filter comes back from the fan-out too: the
    // listing rule is cut by the caller's own line, not by the `id=` the
    // composition gathers with, which dropped every byline (item 4).
    assertEquals(
      await rows('.recipe&.created'),
      await rows('.recipe&.created', agent, 'recipes'),
    )
    assertEquals(
      (await rows('.recipe&.created')).map((r) => !!r.created?.at),
      [true, true],
    )
    // `.doc` is a platform word both stores speak, so the answer is both
    // apps' rows — and the cake is one row, not two. Scope the fixtures by
    // identity because each store also carries its schema's titled entities.
    assertEquals(
      (await rows(`.doc&.entity.eid=${cake},${pancakes},${zester}`))
        .map((r) => r.doc!.title),
      ['Lemon cake', 'Pancakes', 'Lemon zester'],
    )
    // `*` is the debugging form: every component, wherever it lives.
    let [whole] = await rows(`.doc.title~="Lemon cake"&*`)
    assertEquals(whole.recipe!.serves, 4)
    assertEquals(whole.loan!.to, 'Maya')
    // A word nobody planted is nobody's, and the store's own sentence says so
    // rather than an empty answer.
    await assertRejects(
      () => agent.tool('graph_query', { filter: '.sandwich' }),
      Error,
      'unknown prop',
    )
    // A slip names the word it is closest to, and the app's own words say
    // what the app declares.
    let refused = (args: Record<string, unknown>) =>
      agent.tool('graph_query', args).then(() => '', (e: Error) => e.message)
    assertStringIncludes(
      await refused({ q: '.recipy' }),
      '(closest declared: .recipe)',
    )
    assertStringIncludes(
      await refused({ q: '.sandwich', app: 'lending' }),
      "the app's vocab.json does not declare it (it declares .loan)",
    )
    // Search with no app merges the ranked hits of every app.
    let found = (await agent.answer('search', { text: 'lemon' })).rows
    assertEquals(
      found.filter((r) => [cake, pancakes, zester].includes(r.entity.eid))
        .map((r) => (r.hit as Hit).title).sort(),
      ['Lemon cake', 'Lemon zester'],
    )
    // A hit is its entity and line alone; graph_show reads the whole row,
    // the app's own components with it.
    let shown = await agent.answer('graph_show', { ids: [cake] })
    assertEquals(
      (shown.rows as { recipe?: { serves: number } }[])[0].recipe?.serves,
      4,
    )
    // What a search reads is what the vocabulary declares searched — @yaks/doc
    // says so of its title and body, and a property that declares nothing is
    // stored, readable, and not found by a bare word. These two apps declare
    // nothing of their own; the one below declares `"search": true` and is
    // found by it.
    await agent.tool('graph_apply', {
      app: 'lending',
      entities: [{
        entity: { eid: '$marzipan' },
        doc: { title: 'Kitchen notes' },
        loan: { to: 'marzipan' },
      }],
    })
    assertEquals(
      (await agent.answer('search', { text: 'marzipan' })).rows.map((r) =>
        (r.hit as Hit).title
      ),
      [],
    )

    // A bare word is a text pred in the query grammar, so narrowing a search
    // is graph_query with the words in the line — and the ordinary rule about
    // which components an answer carries is back with it.
    let narrowed = JSON.parse(
      await agent.tool('graph_query', { q: 'lemon&.recipe' }),
    ) as { doc?: { title: string }; recipe: { serves: number } }[]
    assertEquals(narrowed.map((r) => r.recipe.serves), [4])
    assertEquals(narrowed.map((r) => r.doc), [undefined])

    // What another person keeps in their own space is not in reach: her app
    // is private, he is nobody there, and her component never appears on the
    // bundle he reads — even though it is written on the same eid.
    let maya = await k.account()
    let hers = connector(k, maya.cookie)
    await made(hers, 'diary', 'entryline', { note: txt }, 'private')
    await hers.tool('graph_apply', {
      app: 'diary',
      entities: [{ entity: { eid: cake }, entryline: { note: 'he baked it' } }],
    })
    assertEquals('entryline' in (await rows(`id=${cake}`))[0], false)
    // His word is not even a word in her reach: the one store she can read
    // never planted `recipe`, and a line every store in reach refuses is the
    // first store's sentence (reach.ts asked). It answered an empty set while
    // the grammar's learned words were process-wide — her parse borrowed his
    // store's vocabulary, in whichever order the isolate happened to plant
    // them (T-32814).
    assertStringIncludes(
      await rows('.recipe', hers).then(() => '', (e: Error) => e.message),
      'unknown prop: .recipe',
    )
    assertEquals((await rows(`id=${cake}`, hers))[0].entity.eid, cake)
  } finally {
    await k.stop()
  }
})

// A write is routed by component (T-32700): each one goes to the app that
// declares it, a shared one to the app named or the app the entity already
// lives in, and the parts are admitted everywhere before any of them commits.
test('a write with no app routes each component to its own app', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    let made = async (
      slug: string,
      comp: string,
      props: Record<string, unknown>,
    ) => {
      await agent.tool('app_new', { blank: true, slug, title: slug })
      await agent.tool('app_files', {
        app: slug,
        files: [{
          path: 'vocab.json',
          content: vocabFile({ [comp]: props }),
        }],
      })
      await agent.tool('app_deploy', { app: slug })
    }
    await made('recipes', 'recipe', { serves: num })
    await made('lending', 'loan', { to: txt })
    let rows = async (filter: string, app?: string) =>
      JSON.parse(
        await agent.tool('graph_query', { filter, ...(app ? { app } : {}) }),
      ) as {
        entity: { eid: string }
        doc?: { title: string }
        recipe?: { serves: number }
        loan?: { to: string }
        created?: { by: string | { eid: string; name: string } }
        _stores?: Record<string, string>
      }[]

    // A new entity with one app's word: the title rides with it, because a
    // shared word with nowhere else to go belongs to the app whose own words
    // are in the same bundle.
    let said = await agent.tool('graph_apply', {
      entities: [{
        entity: { eid: '$cake' },
        doc: { title: 'Lemon cake' },
        recipe: { serves: 4 },
      }],
    })
    let cake = minted(said, '$cake')
    assertEquals(
      (await rows(`.doc&id=${cake}`, 'recipes')).map((r) => r.entity.eid),
      [cake],
    )
    assertEquals((await rows(`.doc&id=${cake}`, 'lending')).length, 0)

    // A rehearsal answers what the kept write would have, name resolved, and
    // keeps none of it: not in the app's store, not anywhere.
    let pie = minted(
      await agent.tool('graph_apply', {
        bundles: [{
          entity: { eid: '$pie' },
          doc: { title: 'Apple pie' },
          recipe: { serves: 6 },
        }],
        check: true,
      }),
      '$pie',
    )
    assert(pie != '$pie')
    assertEquals(
      (await rows(`.doc&id=${cake},${pie}`, 'recipes')).map((r) =>
        r.entity.eid
      ),
      [cake],
    )

    // One bundle wearing two apps' words: the loan is the lending app's row,
    // the retitle lands where the title already lives, and the call is one.
    let spans = JSON.parse(
      await agent.tool('graph_apply', {
        entities: [{
          entity: { eid: cake },
          doc: { title: 'Lemon drizzle' },
          loan: { to: 'Maya' },
        }],
      }),
    ) as {
      entity: { eid: string }
      doc?: { title: string }
      loan?: { to: string }
      $actor?: unknown
    }[]
    // And one bundle back, though two stores each answered their own half
    // (T-34294) — with none of the `$` words the pipeline speaks in.
    assertEquals(spans.length, 1)
    assertEquals(spans[0].entity.eid, cake)
    assertEquals(spans[0].doc!.title, 'Lemon drizzle')
    assertEquals(spans[0].loan!.to, 'Maya')
    assertEquals(spans[0].$actor, undefined)
    // Where each half landed is what the stores themselves say.
    assertEquals(
      (await rows(`id=${cake}`, 'recipes'))[0].doc!.title,
      'Lemon drizzle',
    )
    assertEquals((await rows(`id=${cake}`, 'lending'))[0].loan!.to, 'Maya')
    let [bundle] = await rows(`id=${cake}`)
    assertEquals(bundle.recipe!.serves, 4)
    assertEquals(bundle.loan!.to, 'Maya')
    assertMatch(bundle._stores!.doc, /\/recipes$/)
    assertMatch(bundle._stores!.loan, /\/lending$/)

    // A routed write carries the same vouch a page's write does, so a store
    // it lands in — one that had never met this person — mints them with a
    // name and the byline reads as one: `created.by` is {eid, name} in the
    // lending store, and the fan-out says the same (C-32800 item 5).
    for (
      let by of [
        (await rows('.loan&.created', 'lending'))[0].created!.by,
        (await rows('.loan&.created'))[0].created!.by,
      ]
    ) {
      assertEquals(typeof by == 'string' ? by : by.name, jeff.name)
    }

    // A refusal in one store leaves the other unwritten: every part is
    // admitted before any of them commits.
    await assertRejects(
      () =>
        agent.tool('graph_apply', {
          entities: [{
            entity: { eid: cake },
            recipe: { serves: 12 },
            loan: { to: 'Bo' },
            was: { loan: { to: 'f'.repeat(64) } },
          }],
        }),
      Error,
      'lending',
    )
    assertEquals((await rows(`id=${cake}`))[0].recipe!.serves, 4)
    assertEquals((await rows(`id=${cake}`))[0].loan!.to, 'Maya')

    // A shared word on a new entity that two apps could equally claim is a
    // question, not a guess.
    await assertRejects(
      () =>
        agent.tool('graph_apply', {
          entities: [{
            entity: { eid: '$zester' },
            doc: { title: 'Zester' },
            recipe: { serves: 1 },
            loan: { to: 'Bo' },
          }],
        }),
      Error,
      'which app should doc go in?',
    )

    // Arguments sent as a string are the caller's mistake, answered as one.
    await assertRejects(
      () => agent.tool('graph_apply', JSON.stringify({ bundles: [] })),
      Error,
      'not a string',
    )

    // Death is the whole entity's: it clears every store holding a piece.
    await agent.tool('graph_apply', {
      entities: [{ entity: { eid: cake }, tombstone: {} }],
    })
    assertEquals((await rows(`id=${cake}`)).length, 0)
    assertEquals((await rows(`id=${cake}`, 'recipes')).length, 0)
    assertEquals((await rows(`id=${cake}`, 'lending')).length, 0)
  } finally {
    await k.stop()
  }
})

// The meter as the agent reads it (T-32757): the hourly sweep's rows, seeded
// here through the one door into the meta store, come back in app_list beside
// the version. The sweep's own parse is usage_test.ts's; what this holds is
// that the word landed in the directory's store and that the answer says it.
test('app_list answers what the month cost', async () => {
  let k = await kernel()
  let metered35 = unique('metered35')
  try {
    let { cookie, eids, email } = await seed(k, [
      { slug: metered35, apps: ['recipes'] },
    ])
    let agent = connector(k, cookie)
    let month = monthOf(new Date())
    let at = new Date().toISOString()
    let spent = {
      month,
      requests: 1200,
      rows_read: 48358,
      rows_written: 1632,
      bytes: 252_706_816,
      at,
    }
    // What the sweep read of the space's photos and files: all of them the
    // app's (held.ts).
    let files = 5 * 1024 ** 2
    await meta(k).apply([
      {
        entity: { eid: eids[`${metered35}/recipes`] },
        meter: { ...spent, files },
      },
      {
        entity: { eid: eids[metered35] },
        meter: { ...spent, files },
      },
    ])
    // A directory write empties the kernel's 30-second read cache
    // (directory.ts), and the seeding above went in through the graph tier,
    // which is not that door. The sweep itself writes through `stamp`, which
    // clears it; a test standing in for the sweep says so here instead of
    // waiting out a TTL.
    await agent.tool('space_set', {
      space: email.split('@')[0],
      title: 'Too',
    })
    let said = await agent.answer('app_list', { space: metered35 })
    let [space] = (said.value as { spaces: Listed[] }).spaces
    assertEquals(space.apps[0].usage, { requests: 1200, bytes: 252_706_816 })
    // What each app holds of the space's storage (T-124320), against the
    // space's ceilings, in words and as data.
    assertEquals(space.apps[0].held, { bytes: 252_706_816, files })
    assertEquals(space.standing.limits.bytes?.used, 252_706_816)
    assertEquals(space.standing.limits.files?.used, files)
    assertStringIncludes(
      said.text,
      'holds 241 MB of app data and 5 MB of photos and files',
    )
    assertStringIncludes(said.text, '5 MB of 1 GB of photos and files')

    // The one number analytics cannot answer: what a store weighs. It comes
    // off the store itself (graph.ts `/graph`), which is where the sweep
    // reads it, so a planted store already weighs something.
    let graph = await k.at(
      `${metered35}.yaks.app`,
      '/recipes/api/graph',
      {
        headers: { cookie },
      },
    )
    assert((await graph.json()).bytes > 0, 'the store says what it weighs')

    // Where the space stands against what it is allowed (T-32758), in the
    // same answer, in words and as data: nothing here is near a ceiling, so
    // the line names none.
    assertEquals(space.standing.tier, 'free')
    assertEquals(space.standing.limits.apps, { used: 1, limit: 5 })
    assertEquals(space.standing.limits.requests?.used, 1200)
    assertStringIncludes(
      said.text,
      '1 of 5 apps, 1,200 of 50,000 request units',
    )
    assert(!said.text.includes('limit'), said.text)

    // The app asked about, in full: its month, and the other address every
    // app has (T-34149), since nobody should have to derive a mailbox.
    assertEquals(space.apps[0].mailbox, `${metered35}.recipes@yaks.app`)
    let recipes = await agent.tool('app_list', {
      space: metered35,
      app: 'recipes',
    })
    assertStringIncludes(recipes, `email ${metered35}.recipes@yaks.app`)
    assertStringIncludes(recipes, 'this month 1,200 request units')
  } finally {
    await k.stop()
  }
})

// The ceilings the agent sees coming (T-32758): a line at 80%, said once; the
// sixth app refused and the fifth not; data past 1 GB refused at the door.
test('the free tier: a warning once, then the refusals', async () => {
  let k = await kernel()
  let brim36 = unique('brim36')
  let heavySpace = unique('heavy36')
  try {
    let { cookie, eids, email } = await seed(k, [
      { slug: brim36, apps: ['one'] },
      { slug: heavySpace, apps: ['big'] },
    ])
    let agent = connector(k, cookie)
    let month = monthOf(new Date())
    let at = new Date().toISOString()
    let row = {
      month,
      rows_read: 0,
      rows_written: 0,
      at,
    }
    await meta(k).apply([
      // 81% of the request ceiling, and nothing else near one.
      {
        entity: { eid: eids[brim36] },
        meter: { ...row, requests: 40_500, bytes: 0 },
      },
      // A gigabyte held: the byte ceiling, exactly at it. The space's reading
      // says so, and so does the size its one app's store reported.
      {
        entity: { eid: eids[heavySpace] },
        meter: { ...row, requests: 0, bytes: 1024 ** 3 },
      },
      {
        entity: { eid: eids[`${heavySpace}/big`] },
        meter: { ...row, requests: 0, bytes: 1024 ** 3 },
      },
    ])
    // The seeding went in through the graph tier, which is not the door that
    // empties the directory's read cache; a directory write is.
    await agent.tool('space_set', {
      space: email.split('@')[0],
      title: 'Too',
    })

    // The line rides the unseen channel, once — the reply after is quiet. A
    // look-up leaves it unsaid: only a call that writes carries the channel.
    let listed = await agent.tool('app_list', { space: brim36 })
    assert(!listed.includes('## ceiling'))
    // The listing's line for the space names the ceiling it is near.
    assertStringIncludes(listed, '40,500 of 50,000 request units')
    assertStringIncludes(listed, 'near the limit for request units')
    let files = { space: brim36, app: 'one' }
    assert(
      !(await agent.tool('app_files', { ...files, op: 'list' }))
        .includes('## ceiling'),
    )
    let said = await agent.tool('app_files', {
      ...files,
      op: 'write',
      path: 'said.txt',
      content: 'said',
    })
    // In the same line the listing says for the space.
    assertStringIncludes(said, `## ceiling\n${brim36}: This month`)
    assertStringIncludes(said, '40,500 of 50,000 request units')
    assertStringIncludes(said, 'near the limit for request units')
    let again = await agent.tool('app_files', { ...files, op: 'discard' })
    assert(!again.includes('## ceiling'), 'the ceiling line is said once')

    // Four more apps make five, which is the tier. The fifth is fine.
    for (let n of [2, 3, 4, 5]) {
      await agent.tool('app_new', {
        blank: true,
        space: brim36,
        slug: `a${n}`,
        title: `A${n}`,
      })
    }
    await assertRejects(
      () =>
        agent.tool('app_new', {
          blank: true,
          space: brim36,
          slug: 'a6',
          title: 'A6',
        }),
      Error,
      'which is 5 apps',
    )
    // And where the ceiling lifts: the pricing page, never a checkout link
    // (usage.ts `atCeiling`).
    await assertRejects(
      () =>
        agent.tool('app_new', {
          blank: true,
          space: brim36,
          slug: 'a6',
          title: 'A6',
        }),
      Error,
      `Compare paid plans in its settings: https://yaks.app/manage/${brim36}/billing`,
    )

    // Data past the ceiling is refused at the app's own door, in the
    // platform's sentence, the way every other refusal is (unseen.ts
    // `refusal`: a no is not a break).
    let heavy36 = client(k, `${heavySpace}.yaks.app`, 'big', cookie)
    let stopped = await heavy36.post([{
      entity: { eid: crypto.randomUUID() },
      doc: { title: 'one more' },
    }])
    assertEquals(stopped.status, 413)
    let why = (await stopped.json()).error
    assertEquals(why.code, 'space_full')
    assertStringIncludes(why.message, 'of app data')
    // What the space holds and which app holds it, so the agent can plan.
    assertStringIncludes(why.message, 'holds 1 GB (big 1 GB)')

    await meta(k).apply([{
      entity: { eid: eids[brim36] },
      meter: { ...row, requests: FREE.requests * 2 },
    }])
    await agent.tool('space_set', {
      space: email.split('@')[0],
      title: 'Quota',
    })
    // A month of visitors past the allowance is news for the owner, never a
    // closed door for the next visitor.
    let over = await k.at(`${brim36}.yaks.app`, '/one/api/graph')
    assertEquals(over.status, 200)
    await over.body?.cancel()
  } finally {
    await k.stop()
  }
})

// An app that means something else by a word @yaks/people keeps is told its
// sign-ups leave those rows alone (@yaks/people `unlike`).
test('a deploy says when its individual is not the people package’s', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'scores',
      title: 'Scores',
    })
    await agent.tool('app_files', {
      app: 'scores',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ individual: { first: num } }),
    })
    assertStringIncludes(
      await agent.tool('app_deploy', { app: 'scores' }),
      "individual differs from @yaks/people's individual",
    )
  } finally {
    await k.stop()
  }
})

// An app that names @yaks/people speaks its words without declaring them, and
// its store runs the package's rule: a typed phone is matchable as E.164.
test('an app naming @yaks/people keeps its people by its rule', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'flock',
      title: 'Flock',
    })
    await agent.tool('app_files', {
      app: 'flock',
      files: [
        { path: 'vocab.json', content: vocabFile({ hymn: { title: txt } }) },
        {
          path: 'package.json',
          content: JSON.stringify({
            dependencies: { '@yaks/people': 'platform' },
          }),
        },
      ],
    })
    await agent.tool('app_deploy', { app: 'flock' })
    await agent.tool('graph_apply', {
      app: 'flock',
      entities: [{
        entity: { eid: '$ann' },
        individual: { first: 'Ann', phone: '(616) 555-0134' },
      }],
    })
    assertStringIncludes(
      await agent.tool('graph_query', {
        app: 'flock',
        q: '.individual&.fields=phone.number',
      }),
      '+16165550134',
    )
  } finally {
    await k.stop()
  }
})

// A word an app declared itself, then left to a package it names (as
// PrintBound's print_* words went to @yaks/print): the store's word grows by
// what the package says of it over the same rows, so the package's code can
// write it, and the deploy names as kept only what the package lacks.
test('a word a package took over is written as the package says it', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    let handOver = async (slug: string, rows: object[]) => {
      await agent.tool('app_new', { blank: true, slug, title: slug })
      await agent.tool('app_files', {
        app: slug,
        op: 'write',
        path: 'vocab.json',
        content: vocabFile({ tmux: { pane: txt, old: txt } }),
      })
      await agent.tool('app_deploy', { app: slug })
      if (rows.length) {
        await agent.tool('graph_apply', { app: slug, entities: rows })
      }
      await agent.tool('app_files', {
        app: slug,
        files: [
          { path: 'vocab.json', content: vocabFile({}) },
          {
            path: 'package.json',
            content: JSON.stringify({
              dependencies: { '@yaks/tmux': 'platform' },
            }),
          },
        ],
      })
      return await agent.tool('app_deploy', { app: slug })
    }
    // An emptied word the package lends is still spoken, so none is dropped.
    let idle = await handOver('idle', [])
    assertEquals(idle.includes('dropped (nothing stored in it): tmux'), false)
    let handed = await handOver('panes', [
      { entity: { eid: '$p' }, tmux: { pane: '%1', old: 'kept' } },
    ])
    assertStringIncludes(
      handed,
      'kept, not in vocab.json (the rows are there): tmux.old —',
    )
    // The package's own property, which the app never declared, is the
    // store's now; the rows written before are still there.
    await agent.tool('graph_apply', {
      app: 'panes',
      entities: [
        { entity: { eid: '$s' }, doc: { title: 'shell' } },
        { entity: { eid: '$q' }, tmux: { pane: '%2', of: '$s' } },
      ],
    })
    let panes = JSON.parse(
      await agent.tool('graph_query', { app: 'panes', q: '.tmux' }),
    ) as { tmux: Record<string, string> }[]
    assertEquals(panes.map((p) => [p.tmux.pane, p.tmux.old]), [
      ['%1', 'kept'],
      ['%2', undefined],
    ])
  } finally {
    await k.stop()
  }
})

// A package grows a word the app's store held as its own before the package
// took it over (as @yaks/print grew PrintBound's print_service, T-6839): the
// app's next release plants it, though the app's own files say nothing new.
test('a property a package adds is written after the app is released again', async () => {
  let k = await kernel()
  let tmux = vocabFacets['@yaks/tmux']!.docs!.find((d) => d.$defs?.tmux)!
  let props = tmux.$defs!.tmux!.properties!
  try {
    let agent = connector(k, (await k.account()).cookie)
    let app = 'lent'
    let pane = (more: object) =>
      agent.tool('graph_apply', {
        app,
        entities: [{ entity: { eid: '$p' }, tmux: { pane: '%1', ...more } }],
      })
    await agent.tool('app_new', { blank: true, slug: app, title: app })
    await agent.tool('app_files', {
      app,
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ tmux: { pane: txt } }),
    })
    await agent.tool('app_deploy', { app })
    await pane({})
    await agent.tool('app_files', {
      app,
      files: [
        { path: 'vocab.json', content: vocabFile({}) },
        {
          path: 'package.json',
          content: JSON.stringify({
            dependencies: { '@yaks/tmux': 'platform' },
          }),
        },
      ],
    })
    await agent.tool('app_deploy', { app })
    await assertRejects(() => pane({ grew: 'y' }))
    props.grew = txt
    await agent.tool('app_deploy', { app })
    await pane({ grew: 'y' })
  } finally {
    delete props.grew
    await k.stop()
  }
})

// One word, one home (T-32728): a second app in the space naming a word the
// space already has uses it there — nothing is planted twice, the writes land
// in the home store, a new property grows the home's table, and a shape
// conflict is the only refusal.
test('a word the space already has is used where it lives', async () => {
  let k = await kernel()
  try {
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
    // table, additively — and is then writable from either app.
    let grew = await manifest('lending', {
      book: { title: txt, isbn: txt },
      loan: { to: txt },
    })
    assertStringIncludes(grew, 'added: book.isbn')
    await agent.tool('graph_apply', {
      app: 'lending',
      entities: [{ entity: { eid: piranesi }, book: { isbn: '978' } }],
    })
    assertEquals(
      (await rows(`id=${piranesi}`, 'reading-list'))[0].book!.isbn,
      '978',
    )

    // A command of the lending app may name the borrowed word — the word is
    // this app's to write either way — and the call goes where it lives.
    let lent = { book: { title: txt, isbn: txt }, loan: { to: txt } }
    let shelve = (title: string) => ({
      description: 'Add a book to the shelf',
      input: { title: txt },
      required: ['title'],
      apply: { book: { title } },
    })
    let every = { description: 'Every book', query: '.book' }
    await agent.tool('app_files', {
      app: 'lending',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(lent, { shelve: shelve('$title'), shelf: every }),
    })
    let tooled = await agent.tool('app_deploy', { app: 'lending' })
    assertStringIncludes(tooled, 'commands: shelve, shelf')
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

    // The syntax before this one is refused at the door, in the sentence
    // that says what to write instead.
    await agent.tool('app_files', {
      app: 'lending',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(lent, { shelve: shelve('{{title}}') }),
    })
    let old = await assertRejects(() =>
      agent.tool('app_deploy', { app: 'lending' })
    ) as Error
    assertStringIncludes(old.message, '{{arg}} is not a hole any more')
    // And so is a command in the file it was once declared in, in the
    // sentence that says where it goes now (T-38021).
    await agent.tool('app_files', {
      app: 'lending',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(lent),
    })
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
    await agent.tool('app_files', {
      app: 'lending',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(lent, { shelve: shelve('$title'), shelf: every }),
    })
    await agent.tool('app_deploy', { app: 'lending' })

    // The one refusal: the same property with two types, named with both and
    // with the app the word lives in.
    await agent.tool('app_files', {
      app: 'lending',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({
        book: { pages: txt },
        loan: { to: txt },
      }),
    })
    let why = (await assertRejects(
      () => agent.tool('app_deploy', { app: 'lending' }),
      Error,
    )).message
    assertStringIncludes(why, 'book.pages is text here and number in')
    assertStringIncludes(why, 'reading-list, where book lives')
    // Refused whole: the home's property keeps the type its rows were written
    // under, and nothing about it moved.
    assertEquals(
      (await rows(`id=${piranesi}`, 'reading-list'))[0].book!.pages,
      undefined,
    )
  } finally {
    await k.stop()
  }
})

test('a release with local words reads and writes its own records', async () => {
  let k = await kernel()
  let space = unique('local-words')
  try {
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
    await deploy('family', false)
    assertStringIncludes(
      await deploy('history', false),
      'uses: subject from family',
    )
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
  } finally {
    await k.stop()
  }
})

test('a page queries a borrowed word at its home', async () => {
  let k = await kernel()
  let flame74 = unique('flame74')
  try {
    let them = await seed(k, [{
      slug: flame74,
      apps: ['probe', 'vale', 'hill'],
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
    await deploy('hill')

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
    let deleted = await page('query?.fire')
    assertEquals(deleted.status, 200)
    assertEquals(await deleted.json(), [])
    assertEquals(
      await (await page('query?.fire&.count', 'hill')).json(),
      { count: 0 },
    )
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
    assertEquals(
      (await (await page('query?.fire', 'hill')).json())[0].entity.eid,
      newEid,
    )

    await agent.tool('app_delete', {
      space: flame74,
      app: 'vale',
    })
    let remaining = await page('query?.fire', 'hill')
    assertEquals(remaining.status, 200)
    assertEquals(await remaining.json(), [])
    await agent.tool('graph_apply', {
      space: flame74,
      app: 'hill',
      entities: [{ entity: { eid: '$last' }, fire: { village: 'Hill' } }],
    })
    assertEquals(
      (await (await page('query?.fire', 'hill')).json())[0].fire.village,
      'Hill',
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
  } finally {
    await k.stop()
  }
})

test('trash restores a borrowed marker missing from its home declaration', async () => {
  let env!: Env
  let k = await fresh({}, (seen) => env = seen)
  let slug = unique('borrowed-marker')
  try {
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
    await deploy('home', { shelf_note: { words: txt } })
    let space = (await k.dir.space(slug))!
    let home = (await k.dir.app(space, 'home'))!
    let kept = await declarationOf(env, space, home)
    assert(kept.vocab.$defs?.marked_page)

    // Releases made before this fix dropped a property-free component even
    // while another app borrowed it. Keep that old declaration as the input
    // to the trash door.
    let { marked_page: _, ...defs } = kept.vocab.$defs
    let release = crypto.randomUUID()
    await keepDeclaration(env, space, home, release, {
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
  } finally {
    await k.stop()
  }
})

// Which prose is worth finding is the vocabulary's sentence (T-37546):
// @yaks/doc says `"search": true` of its title and body, and an app says it of
// its own properties, beside the type, in the one JSON Schema form the
// guide teaches.
test('an app declares which of its own properties are searched', async () => {
  let k = await kernel()
  try {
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
  } finally {
    await k.stop()
  }
})

for (let plan of ['Plus', 'comped']) {
  test(`${plan} spaces can create and install more than fifty apps`, async () => {
    // The comped plan is tied to the reserved demo space.
    let k = plan == 'comped' ? await fresh() : await kernel()
    try {
      let slug = plan == 'Plus' ? 'plus-limits37' : 'yourname'
      let name = `limits-${plan.toLowerCase()}`
      let { cookie, eids, email } = await seed(k, [
        { slug, apps: ['original'] },
      ])
      let agent = connector(k, cookie)
      let at = { space: slug, app: 'original' }
      await agent.tool('app_files', {
        ...at,
        path: 'index.html',
        content: '<h1>Original</h1>',
      })
      await agent.tool('app_deploy', at)
      await agent.tool('app_publish', { ...at, name })
      if (plan == 'Plus') await onPlus(k, eids[slug])
      let seeded = Array.from({ length: 50 }, (_, i) => ({
        entity: { eid: crypto.randomUUID() },
        doc: { title: `App ${i}` },
        app: {
          slug: `app-${i}`,
          space: eids[slug],
          store: `${slug}/app-${i}`,
          access: 'private',
        },
      }))
      await meta(k).apply(seeded)
      // Refresh the directory after seeding through its graph.
      await agent.tool('space_set', {
        space: email.split('@')[0],
        title: 'Refresh',
      })
      for (let app of ['last', 'over', 'extra']) {
        await agent.tool('app_new', {
          blank: true,
          space: slug,
          slug: app,
          title: app,
        })
      }
      assertStringIncludes(
        await agent.tool('app_install', {
          space: slug,
          name,
          as: 'copy',
        }),
        `as ${slug}/copy`,
      )
      await agent.tool('app_delete', { space: slug, app: 'copy' })
      await agent.tool('app_new', {
        blank: true,
        space: slug,
        slug: 'replacement',
        title: 'Replacement',
      })
    } finally {
      await k.stop()
    }
  })
}

// Compare-and-set, through the connector (T-37614). A batch is atomic, which
// says nothing about the read that came before it: two callers who both read
// 40 gold both write 50, and the second is wrong about the world rather than
// about the write. `$was` is the graph's `--ff-only` — the SHA-256 of the
// value as it was read, per property — and the batch is refused whole when that
// property has moved since.
test(
  'a $was precondition refuses a batch built on a value that moved',
  async () => {
    let k = await kernel()
    try {
      let jeff = await k.account()
      let agent = connector(k, jeff.cookie)
      await agent.tool('app_new', {
        blank: true,
        slug: 'idler',
        title: 'Idler',
      })
      await agent.tool('app_files', {
        app: 'idler',
        files: [{
          path: 'vocab.json',
          content: vocabFile({ player: { gold: num, claimed: txt } }),
        }],
      })
      await agent.tool('app_deploy', { app: 'idler' })
      let hero = minted(
        await agent.tool('graph_apply', {
          app: 'idler',
          entities: [{
            entity: { eid: '$p' },
            player: { gold: 40, claimed: 'day 1' },
          }],
        }),
        '$p',
      )
      // What both claimants read, hashed the way the graph hashes it.
      let read = token('day 1')
      let claim = (gold: number, day: string) =>
        agent.tool('graph_apply', {
          app: 'idler',
          entities: [{
            entity: { eid: hero },
            player: { gold, claimed: day },
            $was: { player: { claimed: read } },
          }],
        })
      await claim(50, 'day 2')
      // The second reward, built on the same read, is refused by name — and the
      // sentence says which property moved, so the caller re-reads and merges.
      let conflict = await assertRejects(
        () => claim(60, 'day 2'),
        Error,
        'player.claimed',
      )
      assertStringIncludes(conflict.message, 'current: "day 2"')
      let retry = conflict.message.match(
        /Re-read with graph_query (\{[^\n]+\})/,
      )
      assert(retry)
      let [row] = JSON.parse(
        await agent.tool('graph_query', JSON.parse(retry[1])),
      ) as { player: { gold: number; claimed: string } }[]
      assertEquals(row.player, { gold: 50, claimed: 'day 2' })
    } finally {
      await k.stop()
    }
  },
)

// Numbers are @yaks/id's, and an app's store does not load it (T-37831): an
// entity there is called by the eid its client minted, the answer carries no
// number to read, and asking the store to mint one is refused by name rather
// than answered with a bundle that has none.
test('an app store answers eids and no numbers, and refuses $num', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'recipes',
      title: 'Recipes',
    })
    await agent.tool('app_files', {
      app: 'recipes',
      files: [{
        path: 'vocab.json',
        content: vocabFile({ recipe: { serves: num } }),
      }],
    })
    await agent.tool('app_deploy', { app: 'recipes' })
    let wrote = JSON.parse(
      await agent.tool('graph_apply', {
        app: 'recipes',
        entities: [{
          entity: { eid: '$cake' },
          doc: { title: 'Lemon cake' },
          recipe: { serves: 4 },
        }],
      }),
    ) as { entity: { eid: string; num?: number } }[]
    assert(wrote.every((b) => b.entity.num == null), JSON.stringify(wrote))

    // And the read says the same: `id=` answers the whole bundle, stamps and
    // all, and the spine on it carries the eid and the archetype it was filed
    // under — no number to read.
    let [whole] = JSON.parse(
      await agent.tool('graph_query', {
        app: 'recipes',
        filter: `id=${wrote[0].entity.eid}`,
      }),
    ) as { entity: Record<string, unknown> }[]
    assert(!('num' in whole.entity), JSON.stringify(whole.entity))

    // A request nothing answers is a refusal naming it, never a silent write.
    await assertRejects(
      () =>
        agent.tool('graph_apply', {
          app: 'recipes',
          entities: [{
            entity: { eid: '$tart' },
            recipe: { serves: 2 },
            $num: true,
          }],
        }),
      Error,
      '$num',
    )
  } finally {
    await k.stop()
  }
})

// The platform's admin, an owner of `yak`, reads and fixes any app's rows by
// naming its space and app, as its owner would: through the store's own
// apply, recorded as the admin (T-63550), and puts back the version that
// should be live. Anybody else gets nothing new.
test('the platform admin reads, patches and rolls back an app it holds no seat in', async () => {
  let k = await kernel()
  try {
    let them = await k.account()
    let theirs = connector(k, them.cookie)
    let space = unique('own')
    let at = { space, app: 'sounds' }
    await owned(k, them.person, space)
    await theirs.tool('app_new', {
      blank: true,
      space,
      slug: 'sounds',
      title: 'sounds',
    })
    await theirs.tool('app_files', {
      ...at,
      files: [{
        path: 'vocab.json',
        content: vocabFile({ sfx: { notes: txt } }),
      }],
    })
    await theirs.tool('app_deploy', at)
    let bell = minted(
      await theirs.tool('graph_apply', {
        ...at,
        bundles: [{ entity: { eid: '$bell' }, sfx: { notes: 'doorbell' } }],
      }),
      '$bell',
    )
    type Row = { sfx: { notes: string }; updated?: { by: unknown } }
    let rows = async (agent: typeof theirs) =>
      JSON.parse(
        await agent.tool('graph_query', { ...at, q: '.sfx&?updated' }),
      ) as Row[]
    let patch = (agent: typeof theirs) =>
      agent.tool('graph_apply', {
        ...at,
        bundles: [{ entity: { eid: bell }, sfx: { notes: 'chime' } }],
      })

    let admin = connector(k, k.owner.cookie)
    assertEquals((await rows(admin)).map((r) => r.sfx.notes), ['doorbell'])
    await patch(admin)
    let [row] = await rows(theirs)
    assertEquals(row.sfx.notes, 'chime')
    assertStringIncludes(JSON.stringify(row.updated), k.owner.person)

    // And moves the app back to a version, as its owner would.
    await theirs.tool('app_files', { ...at, path: 'a.txt', content: 'a' })
    await theirs.tool('app_deploy', at)
    await admin.tool('app_rollback', { ...at, version: 1 })
    assertStringIncludes(await theirs.tool('app_versions', at), 'v1')

    let stranger = connector(k, (await k.account()).cookie)
    for (
      let [tool, args] of [
        ['app_files', { ...at, op: 'list' }],
        ['app_versions', at],
      ] as const
    ) {
      let error = await assertRejects(() => stranger.tool(tool, args), Error)
      assertStringIncludes(error.message, `not a member of ${space}`)
      assertStringIncludes(
        error.message,
        'ask an owner to invite you with member_add',
      )
      assertStringIncludes(error.message, 'as the platform admin')
      assertStringIncludes(
        error.message,
        JSON.stringify({
          space,
          email: '<your sign-in email>',
          role: 'viewer',
        }),
      )
    }
    let malformed = await assertRejects(
      () =>
        theirs.tool('app_files', {
          ...at,
          op: 'list',
          space: `${space})|(.member.space.space.slug=${space}`,
        }),
      Error,
      'space: pass a space slug or eid',
    )
    assertStringIncludes(malformed.message, 'app_list()')
    await assertRejects(() => rows(stranger), Error, 'not a member')
    await assertRejects(() => patch(stranger), Error, 'not a member')
    await assertRejects(
      () => stranger.tool('app_rollback', { ...at, version: 2 }),
      Error,
      'not a member',
    )
  } finally {
    await k.stop()
  }
})

// Support acts on a person's space through the platform role, never by
// joining it (T-6877): the admin releases, changes an app's settings and
// reads the space's connections at the doors its owner uses, with no seat.
test('the platform admin releases, sets and reads connections in a space it holds no seat in', async () => {
  let k = await kernel()
  try {
    let them = await k.account()
    let theirs = connector(k, them.cookie)
    let admin = connector(k, k.owner.cookie)
    let stranger = connector(k, (await k.account()).cookie)
    let space = unique('help')
    let at = { space, app: 'shop' }
    await owned(k, them.person, space)
    await theirs.tool('app_new', {
      blank: true,
      space,
      slug: 'shop',
      title: 'shop',
    })
    for (let agent of [stranger, admin]) {
      let acts = [
        () => agent.tool('app_files', { ...at, path: 'a.txt', content: 'a' }),
        () => agent.tool('app_files', { ...at, op: 'list' }),
        () => agent.tool('app_files', { ...at, op: 'read', path: 'a.txt' }),
        () => agent.tool('app_deploy', at),
        () => agent.tool('app_set', { ...at, slug: 'store' }),
        () => agent.answer('store_connection_list', { space }),
      ]
      if (agent == stranger) {
        for (let act of acts) await assertRejects(act, Error, 'not a member')
      } else for (let act of acts) await act()
    }
    assertStringIncludes(
      await theirs.tool('app_versions', { space, app: 'store' }),
      'v1',
    )
  } finally {
    await k.stop()
  }
})
