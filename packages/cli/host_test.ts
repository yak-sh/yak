import { line } from '@yaks/query'
import { writeLog } from '@yaks/sqlite/writes'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import type { Handler } from '@yaks/api'
import * as apiVocab from '@yaks/api/vocab'
import * as apiGraph from '@yaks/api/graph'
import * as apiTools from '@yaks/api/tools'
import * as apiRoutes from '@yaks/api/routes'
import * as mcpRoutes from '@yaks/mcp/routes'
import * as mcpTools from '@yaks/mcp/tools'
import { argsOf, type Bundle, type Comp, detached, mint } from '@yaks/graph'
import { answerOf, CallError, toolEid } from '@yaks/tools'
import type { VocabDoc } from '@yaks/vocab'
import { prefixes } from '@yaks/id'
import { channel, type Event } from '@yaks/trace'
import { kits, themes } from '@yaks/ui'
import { ids } from '@yaks/id/graph'
import { blobKeywords, blobRead } from '@yaks/blob'
import { plugins as blobPlugins } from '@yaks/blob/graph'
import { processDoc, selfEid } from '@yaks/process'
import { effectDoc, held, take } from '@yaks/effects'
import { runs as effectRuns } from '@yaks/effects/tools'
import {
  compose as composing,
  type ComposeOpts,
  type Config,
  dbOf,
  every,
  facet,
  type Options,
  read,
  type Role,
  writer,
} from './host.ts'
import { type Facets, type Load } from '@yaks/host'
import { sealed } from '@yaks/secrets'
import { col, lit, select, table } from '@yaks/sql'
import { writes } from '@yaks/api/log'
import { open } from '@yaks/sqlite/db'
import * as disk from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { meta, REQUIRED } from '@yaks/sqlite/meta'
import { signer } from './local.ts'
import { via } from './run.ts'
import { clock, test, until } from '@yaks/testing'
import { claude, codex } from '@yaks/spawn'
import { sessionEid } from '@yaks/session/who'
import { BY, CALLER, HEADER } from '@yaks/tunnel'
import { voice, wear } from '@yaks/persona'
import { parse as parseToml } from 'smol-toml'

// The host of these tests, as its own writes are signed: this process, whose
// row every composition here writes on the way in.
let me = selfEid()
// Who a stamp says wrote a row, and through what.
let through = (c: Comp) => [c.by, c.via]
let ana = {
  by: '00000000-0000-4000-8000-000000000001',
  via: '00000000-0000-4000-8000-000000000002',
}
let jo = '00000000-0000-4000-8000-000000000003'

let doc: VocabDoc = {
  title: 'shop',
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: {
        num: { type: 'number', stamped: true },
        prefix: { type: 'string', stamped: true },
      },
    },
    // Provenance, so a write shows whose it was: the stamp phase fills what
    // the vocabulary declares.
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', stamped: true },
        by: { type: 'string', stamped: true },
        via: { type: 'string', stamped: true },
      },
    },
    // Its other half: an entity that is touched twice is stamped twice, and
    // a call is — written, claimed, answered (@yaks/graph `stamps`).
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', stamped: true },
        by: { type: 'string', stamped: true },
      },
    },
    book: {
      component: true,
      kind: true,
      // The letter its human ids wear — @yaks/id's keyword, which no plugin
      // registers and every host needs.
      prefix: 'K',
      type: 'object',
      properties: {
        // A property that says its words are worth looking for: the host cuts
        // the index from this alone (@yaks/fts).
        title: { type: 'string', search: true },
        price: { type: 'number' },
      },
    },
    book_list: {
      tool: true,
      noun: 'book',
      verb: 'list',
      description: 'every book',
      input: {},
      readOnly: true,
    },
    book_add: {
      tool: true,
      noun: 'book',
      verb: 'add',
      description: 'shelve one',
      input: { title: { type: 'string' } },
    },
  },
}

// What a commit to the shop owes: a note and a price for every new book.
let owes: VocabDoc = {
  $defs: {
    book_seen: { effect: true, created: ['book'] },
    book_priced: {
      effect: true,
      created: ['book'],
    },
  },
}

// A plugin's facets, written here rather than on disk: `compose` takes how a
// plugin's subpath becomes a module, so a test never writes a package to be
// imported. What a plugin does not export is what it does not have.
type Plugged = Partial<Facets>

let shop: Plugged = {
  // …and the process words, because a host signs with the row it writes for
  // itself: a graph that cannot say what a process is has nobody to sign as.
  vocab: { docs: [doc, processDoc] },
  tools: {
    // A factory, like every facet: what a run needs from the host, it takes
    // here.
    runs: () => ({
      // A tool answers bundles: the entities it found, and nothing else.
      book_list: (_, graph) => graph.read('.book'),
      // And a writing one answers the entity it wants made. It never writes
      // itself: what it answers is landed for it, as whoever asked.
      book_add: (call) => [{
        entity: { eid: '$made' },
        book: { title: String(argsOf(call).title) },
        content: { body: `shelved ${argsOf(call).title}` },
        output: { source: call.entity.eid },
      }],
    }),
  },
  routes: {
    routes: () => [{
      method: 'GET',
      path: '/shop/*',
      handle: (request) => new Response(new URL(request.url).pathname),
    }],
  },
}

// The HTTP composition uses its modules as inputs to the loader boundary,
// beside each test's inline plugins. Other installed plugins use the loader.
let http: Record<string, Plugged> = {
  '@yaks/api': {
    vocab: apiVocab,
    graph: apiGraph,
    tools: apiTools,
    routes: apiRoutes,
  },
  '@yaks/mcp': { routes: mcpRoutes, tools: mcpTools as Facets['tools'] },
}

let only = (mods: Record<string, Plugged>) =>
<F extends keyof Facets>(
  spec: string,
  name: F,
): Promise<Facets[F] | null> => {
  let plugged = mods[spec] ?? http[spec]
  return plugged || !spec.startsWith('@yaks/')
    ? Promise.resolve((plugged?.[name] ?? null) as Facets[F] | null)
    : facet(spec, name)
}

// The two packages a host lists when it wants HTTP: one hosts the routes, the
// other is a route on it.
let HTTP = Object.keys(http)

// What a host that listed them answers with. A test asking for a handler has
// composed @yaks/api, so an absent one is that test's own bug.
let serving = (host: { handler?: Handler }): Handler => {
  if (!host.handler) throw new Error('this host composed no handler')
  return host.handler
}

// Every role the config's graph has: what a test here assembles, unless it is
// about which roles a process serves.
let compose = (config: Config, load?: Load, opts?: ComposeOpts) =>
  composing(config, every(config), load, opts)

// A config file read from text in memory, under a name it resolves against.
let readAs = (path: string, text: string) => read(path, () => text)

test('a config resolves its database and its relative plugins against itself', () => {
  let config = readAs(
    '/box/yak.json',
    JSON.stringify({
      db: 'graph.db',
      plugins: ['./plugins/mail', '@yaks/session'],
      port: 9000,
    }),
  )
  assertEquals(config.db, '/box/graph.db')
  assertEquals(config.plugins, [
    'file:///box/plugins/mail',
    '@yaks/session',
  ])
  assertEquals(config.port, 9000)
})

test('a config that is not an object, or not JSON, says which file', () => {
  assertThrows(
    () => readAs('/box/list.json', '[1, 2]'),
    Error,
    'a config is a JSON object',
  )
  assertThrows(() => readAs('/box/bad.json', '{'), Error, 'bad.json')
})

test('a host without a database refuses rather than guessing one', () => {
  // An environment with no DB_PATH in it: the process's own is shared by every
  // test running beside this one, and the gate sets it.
  assertThrows(
    () => dbOf({ plugins: [] }, () => undefined),
    Error,
    'there is no default',
  )
})

test('compose takes each facet from its own subpath, and mounts the doors', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', ...HTTP] },
    only({ shop }),
  )
  try {
    assertEquals(host.vocab.comp('book')?.name, 'book')
    // Each component is known by the plugin that declared it.
    assertEquals(host.vocab.comp('book')?.namespace?.label, 'shop')
    // The generic tier is this graph's own, ahead of the plugins': one list,
    // which the command line runs and `/mcp` restates for itself. `search` is
    // there because a property of this vocabulary said `search: true`, and
    // `serve` is the verb the package in the config brought with it.
    let names = host.tools.map((t) => t.name)
    let at = (name: string) => names.indexOf(name)
    for (let name of ['search', 'book_list', 'book_add', 'serve']) {
      assert(at(name) >= 0, `${name} in ${names}`)
    }
    assert(at('graph_apply') < at('book_list'), String(names))

    let applied = await serving(host)(
      new Request('http://h/apply', {
        method: 'POST',
        body: JSON.stringify([{
          entity: { eid: 'b1' },
          book: { title: 'Spring', price: 12 },
        }]),
      }),
    )
    assertEquals(applied.status, 200)
    // The door signs what it applied with the identity it authenticated,
    // whatever the client said about itself.
    assertEquals(through((await applied.json())[0].created), [undefined, me])

    let found = await serving(host)(new Request('http://h/query?q=.book'))
    assertEquals((await found.json())[0].book.title, 'Spring')

    let mine = await serving(host)(new Request('http://h/shop/anything'))
    assertEquals(await mine.text(), '/shop/anything')

    let missing = await serving(host)(new Request('http://h/nowhere'))
    assertEquals(missing.status, 404)
  } finally {
    host.close()
  }
})

test("a keyed write at a box's door keeps its receipt in the file's write log, and a resend after a reopen is told the same", async () => {
  let db = open(':memory:')
  let config = { db: ':memory:', plugins: ['shop', ...HTTP] }
  let send = async () => {
    let host = await compose(config, only({ shop }), { db })
    try {
      let r = await serving(host)(
        new Request('http://h/apply', {
          method: 'POST',
          headers: { 'idempotency-key': 'outbox:once' },
          body: '[{"entity":{"eid":"$b"},"book":{"title":"Once"}}]',
        }),
      )
      return [r.status, await r.text()]
    } finally {
      await host.close()
    }
  }
  try {
    let first = await send()
    assertEquals(await send(), first)
    let kept = writes(writeLog(db), undefined, true).length
    let books = db.query(
      select({ cols: [col('entity')], from: table('book') }),
    )
    assertEquals([first[0], kept, books.length], [200, 1, 1])
  } finally {
    db.close()
  }
})

// Each statement compiled is kept by the registry it was compiled through, so
// a registry of its own would have every graph compile everything again.
test('two stores of one vocabulary share its read overrides', async () => {
  let load = only({ shop })
  let at = () => compose({ db: ':memory:', plugins: ['shop'] }, load)
  let one = await at(), two = await at()
  try {
    assert(one.vocab === two.vocab)
    assert(one.derived === two.derived)
  } finally {
    await one.close()
    await two.close()
  }
})

test('a numbered host reads an eid in prose as the id it holds', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop'], numbers: true },
    only({
      shop: {
        graph: { plugins: (host) => [ids(host.vocab)] },
        vocab: {
          docs: [{
            ...doc,
            $defs: {
              ...doc.$defs,
              project: { component: true, kind: true, prefix: 'P' },
              note: {
                component: true,
                type: 'object',
                properties: { body: { type: 'string', prose: true } },
              },
            },
          }],
        },
      },
    }),
  )
  try {
    let project = 'a3f19c02-4b00-4000-8000-000000000001'
    let other = 'a3f19c02-4b00-4000-8000-000000000002'
    let [, note] = await host.graph.apply([
      { entity: { eid: project }, project: {} },
      { entity: { eid: 'n1' }, note: { body: `${project} and ${other}` } },
    ])
    let [read] = await host.readable!([note])
    assertEquals(read.note, { body: 'P-1 and #a3f19c024b' })
  } finally {
    host.close()
  }
})

test('a read-only host resolves prose ids without reading every series', async () => {
  let db = open(':memory:')
  let config = { db: ':memory:', plugins: ['shop'], numbers: true }
  let load = only({
    shop: {
      graph: { plugins: (host) => [ids(host.vocab)] },
      vocab: {
        docs: [{
          ...doc,
          $defs: {
            ...doc.$defs,
            note: {
              component: true,
              properties: { body: { type: 'string', prose: true } },
            },
          },
        }],
      },
    },
  })
  try {
    let writer = await compose(config, load, { db })
    let eid = mint()
    try {
      await writer.graph.apply([{ entity: { eid }, book: {} }])
    } finally {
      await writer.close()
    }
    let reader = await composing(config, ['graph'], load, {
      db,
      readOnly: true,
    })
    let events: Event[] = []
    let stop = channel(reader.graph).subscribe((event) => events.push(event))
    try {
      let [note] = await reader.readable!([{
        entity: { eid: mint() },
        note: { body: `See ${eid}` },
      }])
      assertEquals(note.note, { body: 'See K-1' })
      let queries = events.filter((event) => event.kind == 'query')
      assert(
        queries.some((event) =>
          event.query?.includes('.fields=entity.num,entity.prefix')
        ),
      )
      assert(!queries.some((event) => event.name == 'rows'))
    } finally {
      stop()
      await reader.close()
    }
  } finally {
    db.close()
  }
})

// A numbered host numbers what declares a prefix, each letter its own series,
// and nothing else. The write prepares the records whose numbering and address
// we inspect.
{
  let host = await compose(
    { db: ':memory:', plugins: ['shop'], numbers: true },
    only({
      shop: {
        graph: { plugins: (host) => [ids(host.vocab)] },
        vocab: {
          docs: [{
            ...doc,
            $defs: {
              ...doc.$defs,
              session: { component: true, kind: true, prefix: 'S' },
              mail: { component: true, kind: true, prefix: 'E' },
              context_output: { component: true },
              gitobj: { component: true },
            },
          }],
        },
      },
    }),
  )
  let snapshot = 'a3f19c02-4b00-4000-8000-000000000001'
  let made = await host.graph.apply([
    { entity: { eid: 'session' }, session: {} },
    { entity: { eid: 'letter' }, mail: {} },
    { entity: { eid: snapshot }, context_output: {} },
    { entity: { eid: 'blob' }, gitobj: {} },
    { entity: { eid: 'book' }, book: { title: 'Dune' } },
  ])
  let held = await host.graph.read(
    line`.entity.eid=${made.map((b) => b.entity.eid)}`,
  )
  let pair = (eid: string) => {
    let { prefix, num } = held.find((b) => b.entity.eid == eid)!.entity
    return [prefix ?? null, num ?? null]
  }
  test('each declared prefix numbers its own series, and nothing else is numbered', () => {
    assertEquals(pair('session'), ['S', 1])
    assertEquals(pair('letter'), ['E', 1])
    assertEquals(pair('book'), ['K', 1])
    assertEquals(pair(snapshot), [null, null])
    assertEquals(pair('blob'), [null, null])
  })
  // Resolution is the behavior; closing the fixture also drains host effects
  // and cannot be charged to reading one short address.
  let addressed = (await host.graph.address(['#a3f19c024b'])).get(
    '#a3f19c024b',
  )
  await host.close()
  test('an unnumbered entity retains its short address', () => {
    assertEquals(addressed, snapshot)
  })
}

test('a config that numbers entities and reads no number back refuses', async () => {
  await assertRejects(
    () =>
      compose(
        { db: ':memory:', plugins: ['shop'], numbers: true },
        only({ shop }),
      ),
    CallError,
    'add @yaks/id',
  )
})

test('a declared tool nobody runs refuses its first call', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({ shop: { vocab: { docs: [doc] } } }),
  )
  let list = host.tools.find((t) => t.name == 'book_list')!
  await assertRejects(
    async () => await list.run({ entity: { eid: 'c' } }, host.graph),
    Error,
    'declared and not implemented',
  )
  host.close()
})

test('a plugin’s tools are imported by the first call of one of them', async () => {
  let asked: string[] = []
  let load = <F extends keyof Facets>(spec: string, name: F) => {
    asked.push(name)
    return only({
      shop: {
        vocab: { docs: [doc] },
        tools: { runs: () => ({ book_list: () => [], book_add: () => [] }) },
      },
    })(spec, name)
  }
  let host = await compose({ db: ':memory:', plugins: ['shop'] }, load)
  assertEquals(asked.includes('tools'), false)
  let list = host.tools.find((t) => t.name == 'book_list')!
  assertEquals(await list.run({ entity: { eid: 'c' } }, host.graph), [])
  assertEquals(asked.filter((f) => f == 'tools').length, 1)
  host.close()
})

test('a host that names itself writes as itself, and a plugin may say who else', async () => {
  // The plugin names a caller for the requests that carry a token, and says
  // nothing about the rest — which is the host's own writing.
  let told: Plugged = {
    graph: {
      authenticate: () => (r) => r.headers.get('authorization') ? ana : null,
    },
  }
  let host = await compose(
    { db: ':memory:', plugins: ['shop', 'told', ...HTTP] },
    only({ shop, told }),
  )
  try {
    let wrote = async (headers: Record<string, string> = {}) => {
      let said = await serving(host)(
        new Request('http://h/apply', {
          method: 'POST',
          headers,
          body: JSON.stringify([{ entity: { eid: '$b' }, book: {} }]),
        }),
      )
      return await said.json() as Bundle[]
    }

    let stamp = (b: Bundle) => b.created as Comp
    assertEquals(through(stamp((await wrote())[0])), [undefined, me])
    assertEquals(
      stamp((await wrote({ authorization: 'Bearer t' }))[0]).by,
      ana.by,
    )
    // And what the host writes with nobody at any door at all — an effect, a
    // boot pass — is signed the same way.
    let [own] = await host.graph.apply([{ entity: { eid: 'b9' }, book: {} }])
    assertEquals(through(own.created as Comp), [undefined, me])
  } finally {
    host.close()
  }
})

test('a command line writes as the session it names, through the same door as HTTP, or as the person typing it', async () => {
  // The door knows one run by its `x-via`, as @yaks/session's does.
  let told: Plugged = {
    graph: {
      authenticate: () => (r) =>
        r.headers.get('x-via') == 'her-run' ? ana : null,
    },
  }
  let host = await compose(
    { db: ':memory:', plugins: ['shop', 'told'], person: jo },
    only({ shop, told }),
  )
  try {
    await host.runner.ensure()
    let add = async (via?: string, typed = false) =>
      (await host.runner.call({
        entity: { eid: '$call' },
        call: { to: toolEid('book_add'), args: { title: 'Dune' } },
        ...await signer(host, via, typed),
      })).find((b) => b.book)?.created as Comp
    assertEquals((await add('her-run')).by, ana.by)
    // A run the door does not know, or none at all, is nobody's writing
    // through this process.
    assertEquals(through(await add('nobody')), [undefined, me])
    assertEquals(through(await add()), [undefined, me])
    // A line typed at a terminal, naming no session, is the config's person's;
    // a session typed into a terminal is still that session's.
    assertEquals((await add(undefined, true)).by, jo)
    assertEquals((await add('her-run', true)).by, ana.by)
  } finally {
    host.close()
  }
})

test('a process writes itself in, signs with that row, and stamps its exit', async () => {
  let attempts = 0
  let contended: Plugged = {
    ...shop,
    graph: {
      plugins: (host) => {
        let tx = host.storage.tx
        host.storage.tx = (body, opts) => {
          // The writer could not start: no callback ran and nothing committed.
          if (++attempts <= 2) {
            throw Object.assign(new Error('database is locked'), {
              retryable: true,
            })
          }
          return tx(body, opts)
        }
        return []
      },
    },
  }
  let time = clock()
  let pending = compose(
    { db: ':memory:', plugins: ['shop'] },
    only({ shop: contended }),
    { clock: time },
  )
  // Attach the rejection before advancing the timer, so a broken open fails
  // this assertion rather than becoming an unhandled rejection. Opening reads
  // files on its way to the first write, so the clock moves once the first
  // retry is set.
  let result = pending.then((host) => ({ host }), (error) => ({ error }))
  await until(time.pending)
  await time.advance(1000)
  await time.advance(2000)
  let opened = await result
  if ('error' in opened) throw opened.error
  let host = opened.host
  try {
    assertEquals(host.me, me)
    assertEquals(writer(host.vocab)?.via, me)
    let [row] = await host.graph.read(`.process&?created&?exit`)
    assertEquals(row.entity.eid, me)
    assertEquals((row.process as Comp).pid, Deno.pid)
    // …and the row came through itself: a process is the instrument of
    // everything it writes, itself first, so `created.via` is never an id
    // nothing minted, and it acts for nobody, so `created.by` is empty.
    assertEquals(through(row.created as Comp), [undefined, me])
    assertEquals(row.exit, undefined)
  } finally {
    await host.close(7)
  }
  // Closed: the ending is stamped before the file is let go. A fresh host over
  // the same file would read it — this one is :memory:, so the assertion that
  // matters is that `close` took the code without throwing.
})

test('a graph with no `process` word signs nothing', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['bare'] },
    only({ bare: { ...shop, vocab: { docs: [doc] } } }),
  )
  try {
    assertEquals(host.vocab.comp('process'), undefined)
    assertEquals(writer(host.vocab), null)
    let [made] = await host.graph.apply([{ entity: { eid: 'b1' }, book: {} }])
    assertEquals((made.created as Comp | undefined)?.by, undefined)
  } finally {
    host.close()
  }
})

test('two plugins may not both say who is calling', async () => {
  let who: Plugged = { graph: { authenticate: () => () => ({ by: 'a' }) } }
  await assertRejects(
    () =>
      compose(
        { db: ':memory:', plugins: ['a', 'b'] },
        only({ a: who, b: { graph: { ...who.graph } } }),
      ),
    CallError,
    'a door has one',
  )
})

// T-37821, Jeff's words: "compose should be the other way around: if a plugin
// lists routes but @yaks/api is not included, then those facets are ignored."
test('a host with nobody to host routes has no handler, and never asks for them', async () => {
  let asked = 0
  let counted: Plugged = {
    ...shop,
    routes: {
      routes: () => {
        asked++
        return [{
          method: 'GET',
          path: '/shop/*',
          handle: () => new Response(''),
        }]
      },
    },
  }
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({ shop: counted }),
  )
  try {
    assertEquals(host.handler, undefined)
    assertEquals(host.routes, [])
    assertEquals(asked, 0, 'a route was built for a listener nobody composed')
    // And the verb that binds a port is not a tool of a host that cannot
    // answer a request: it comes with the package that can.
    assert(!host.tools.some((t) => t.name == 'serve'), 'serve with no server')
  } finally {
    host.close()
  }
})

test('two plugins may not both host the routes', async () => {
  let hosts: Plugged = { routes: { handler: () => () => new Response('one') } }
  await assertRejects(
    () =>
      compose(
        { db: ':memory:', plugins: ['a', 'b'] },
        only({ a: hosts, b: { routes: { ...hosts.routes } } }),
      ),
    CallError,
    'a host has one',
  )
})

test('a process imports the facets of the roles it serves, and no others', async () => {
  let ran: string[] = []
  let busy: Plugged = {
    effects: { effects: () => ({}) },
    service: { service: () => void ran.push('busy') },
  }
  let asked = (roles: Role[]) => {
    let seen: string[] = []
    let load: Load = (spec, name) => {
      seen.push(`${spec}/${name}`)
      return only({ shop, busy })(spec, name)
    }
    return composing(
      { db: ':memory:', plugins: ['shop', 'busy'] },
      roles,
      load,
    ).then(async (host) => {
      await host.duties(AbortSignal.abort())
      await host.close()
      return seen.sort()
    })
  }
  // A plugin's `./tools` comes with the first call of one of its tools, and
  // nothing here calls one.
  let graph = ['graph', 'vocab']
  let of = (spec: string, names: string[]) => names.map((n) => `${spec}/${n}`)
  assertEquals(
    await asked(['graph']),
    [...of('busy', graph), ...of('shop', graph)],
  )
  assertEquals(ran, [], 'a process that does not serve a service ran it')
  // A plugin's service is a role of its own, so serving it imports that one
  // facet of that one plugin.
  assertEquals(
    await asked(['graph', 'effects', 'busy']),
    [
      ...of('busy', [...graph, 'effects', 'service']),
      ...of('shop', ['effects', ...graph]),
    ].sort(),
  )
  assertEquals(ran, ['busy'])
})

test('a service role names a plugin the config lists', async () => {
  await assertRejects(
    () =>
      composing(
        { db: ':memory:', plugins: ['shop'] },
        ['graph', '@yaks/mial'],
        only({ shop }),
      ),
    CallError,
    'no plugin @yaks/mial',
  )
})

test('a facet that fails to import is loud; one that is absent is skipped', async () => {
  // The default loader tells the two apart by the error: an unknown subpath is
  // a facet the package does not have, and anything else is that facet failing.
  let load = <F extends keyof Facets>(
    _spec: string,
    facet: F,
  ): Promise<Facets[F] | null> => {
    if (facet == 'vocab') return Promise.resolve({ docs: [doc] } as Facets[F])
    if (facet == 'graph') return Promise.reject(new SyntaxError('broken'))
    return Promise.resolve(null)
  }
  await assertRejects(
    () => compose({ db: ':memory:', plugins: ['half'] }, load),
    SyntaxError,
    'broken',
  )
})

test('a rule sees the graph it is part of, and an effect fires on a commit', async () => {
  let seen: string[] = []
  let mod: Plugged = {
    vocab: { docs: [doc, owes] },
    tools: { runs: () => ({ book_list: () => [], book_add: () => [] }) },
    graph: {
      plugins: (host) => [{
        name: 'watcher',
        // The graph is live by the time a hook runs, not while it is built.
        hooks: {
          commit: (bundles) => {
            seen.push(typeof host.graph.apply)
            return bundles
          },
        },
      }],
    },
    effects: {
      effects: () => ({ book_seen: (e) => void seen.push(e.entity.eid) }),
    },
  }
  let host = await compose(
    { db: ':memory:', plugins: ['m'] },
    only({ m: mod }),
  )
  try {
    await host.graph.apply([{ entity: { eid: 'b2' }, book: { title: 'Ada' } }])
    assertEquals(seen, ['function', 'b2'])
  } finally {
    host.close()
  }
})

test('start-up work is owed by a process that starts working the effects, and by nothing else', async () => {
  let booted: string[] = []
  let mod: Plugged = {
    ...shop,
    vocab: {
      docs: [
        doc,
        processDoc,
        effectDoc,
        { $defs: { boot: { effect: true, start: true } } },
      ],
    },
    effects: {
      effects: () => ({ boot: (e) => void booted.push(e.entity.eid) }),
    },
  }
  let host = await composing(
    { db: ':memory:', plugins: ['m'] },
    ['graph', 'effects'],
    only({ m: mod }),
  )
  try {
    let [row] = await host.graph.get([me])
    assertEquals((row.process as Comp).roles, ['graph', 'effects'])
    // Writing itself in owes nothing, and nor does a child's row.
    await host.graph.apply([{ entity: { eid: 'kid' }, process: { pid: 1 } }])
    assertEquals(await host.graph.read('.effect'), [])
    // Starting to work the effects owes it once, about this process.
    await host.fx.work(host.graph)
    await host.fx.work(host.graph)
    assertEquals(booted, [me])
  } finally {
    host.close()
  }
})

// The whole host path, in one place: a word calls the tool here, the ask and
// the answer are written down as they go, and a call somebody else wrote is
// run by the effect the server registers.

let stamp = (row: Bundle) => {
  let { by, via } = row.created as Comp
  return { by, via }
}

test('the door calls the tool, and the call is the transcript', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', ...HTTP] },
    only({ shop }),
  )
  try {
    // What `yak book add --title Spring` is once it reaches the server: one
    // POST to /mcp, which is the only way a line runs a tool here.
    let said = await serving(host)(
      new Request('http://h/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'book_add', arguments: { title: 'Spring' } },
        }),
      }),
    )
    assertEquals(said.status, 200)
    let reply = await said.json() as {
      result: { content: { text: string }[] }
    }
    let text = reply.result.content[0].text

    // What was asked, and what came back, both written down. Nobody named
    // the caller, so the call and the book come through the process for
    // nobody: a process is an instrument, never an actor (@yaks/mcp).
    let [call] = await host.graph.read('.call&?created&?execution')
    assertEquals((call.call as Comp).to, toolEid('book_add'))
    assertEquals(stamp(call), { by: undefined, via: me })
    assertEquals((call.execution as Comp).state, 'done')
    let [result] = await host.graph.read('.result')
    assertEquals((result.result as Comp).call, call.entity.eid)
    let [book] = await host.graph.read('.book&?created')
    assertEquals(stamp(book), { by: undefined, via: me })
    // The reply says the book it made, with the id to find it by.
    assertStringIncludes(text, book.entity.eid)
    assertStringIncludes(text, 'shelved Spring')
  } finally {
    host.close()
  }
})

test('a plugin attaches reply bundles through the host runner', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({
      shop: {
        ...shop,
        graph: {
          reply: () => () =>
            Promise.resolve([{
              entity: { eid: 'owed' },
              content: { body: 'new mail' },
            }]),
        },
      },
    }),
  )
  try {
    await host.runner.ensure(['book_list'])
    let id = mint()
    let landed = await host.runner.call({
      entity: { eid: id },
      call: { to: toolEid('book_list'), args: {} },
    })
    assertEquals(answerOf(landed, id).map((b) => b.entity.eid), ['owed'])
  } finally {
    await host.close()
  }
})

test('a call is claimed by the process running it, so whoever buries that process ends it', async () => {
  let claimed: unknown
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({
      shop: {
        ...shop,
        tools: {
          runs: (host, options) => ({
            ...shop.tools!.runs!(host, options),
            book_list: async (call) => {
              let [row] = await host.graph.get([call.entity.eid])
              claimed = (row.execution as Comp).by
              return []
            },
          }),
        },
      },
    }),
  )
  try {
    await host.runner.ensure(['book_list'])
    await host.runner.call({
      entity: { eid: mint() },
      call: { to: toolEid('book_list'), args: {} },
    })
    assertEquals(claimed, host.me)
  } finally {
    await host.close()
  }
})

test('a call written through the door is run by the effect', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', ...HTTP] },
    only({ shop }),
  )
  try {
    await host.runner.ensure()
    // Nobody is waiting on this one: it is a write like any other, through
    // the door a client uses. The rules are registered as effects, so the
    // call is run because it matched, not because somebody awaited it.
    let wrote = await serving(host)(
      new Request('http://h/apply', {
        method: 'POST',
        body: JSON.stringify([{
          entity: { eid: 'c1' },
          call: {
            to: toolEid('book_add'),
            args: { title: 'Later' },
          },
        }]),
      }),
    )
    assertEquals(wrote.status, 200)
    let [result] = await host.graph.read('.result')
    assertEquals((result.result as Comp).call, 'c1')
    assert(
      (await host.graph.read('.book')).some((b) =>
        (b.book as Comp).title == 'Later'
      ),
    )
  } finally {
    host.close()
  }
})

test('a plugin named with options gets them, beside the host', async () => {
  let said: unknown[] = []
  let host = await compose(
    {
      db: ':memory:',
      plugins: [
        { use: 'shop', with: { open: 'tuesdays' } },
        'quiet',
        ...HTTP,
      ],
    },
    only({
      shop: {
        ...shop,
        routes: {
          routes: (_host, options) => {
            said.push(options)
            return [{
              method: 'GET',
              path: '/open',
              handle: () => new Response(String(options.open)),
            }]
          },
        },
      },
      // A plugin nobody configured is handed an empty object, never
      // undefined: a factory reads its options without guarding first.
      quiet: {
        effects: {
          effects: (_h, options) => {
            said.push(options)
            return {}
          },
        },
      },
    }),
  )
  try {
    assertEquals(said, [{}, { open: 'tuesdays' }])
    let res = await serving(host)(new Request('http://x/open'))
    assertEquals(await res.text(), 'tuesdays')
  } finally {
    host.close()
  }
})

// The `effect` word, which is what makes a host keep a pool at all, and its
// check, which comes with the word: a host that declares `effect_check` and
// implements nothing is a host that refuses to start.
let pooled = (effects: Plugged['effects']): Plugged => ({
  vocab: { docs: [doc, processDoc, effectDoc, owes] },
  tools: {
    runs: (host, options) => ({
      ...shop.tools?.runs?.(host, options),
      ...effectRuns(host, options),
    }),
  },
  effects,
})

let cascade = await compose(
  { db: ':memory:', plugins: ['shop'], depth: 3 },
  only({
    shop: pooled({
      effects: () => ({
        book_seen: (_, _tx, write) =>
          write([{ entity: { eid: mint() }, book: { title: 'Again' } }]),
      }),
    }),
  }),
)
test('the configured depth lets generation three run and stops a cycle there', async () => {
  try {
    await cascade.graph.apply([{
      entity: { eid: mint() },
      book: { title: 'One' },
    }])
    await cascade.fx.work(cascade.graph)
    await cascade.fx.idle()
    assertEquals((await cascade.graph.read('.book')).length, 5)
    assertEquals(await cascade.graph.read('.effect'), [])
  } finally {
    await cascade.close()
  }
})

test('a declared effect with no handler owes no run in a composed host', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({ shop: pooled({ effects: () => ({}) }) }),
  )
  try {
    await host.graph.apply([{ entity: { eid: 'b1' }, book: { title: 'One' } }])
    assertEquals(await host.graph.read('.effect'), [])
    await host.duties(AbortSignal.abort())
    assertEquals(await host.graph.read('.effect'), [])
  } finally {
    await host.close()
  }
})

test('a process that runs no effects owes a run for each declared effect it writes', async () => {
  // The CLI and a server without duties never load the effects' code, so
  // what they write is owed to whichever process does.
  let host = await composing(
    { db: ':memory:', plugins: ['shop'] },
    ['graph'],
    only({ shop: pooled({ effects: () => ({ book_seen: () => {} }) }) }),
  )
  try {
    await host.graph.apply([{ entity: { eid: 'b1' }, book: { title: 'One' } }])
    let rows = await host.graph.read('.effect')
    assertEquals(
      rows.map((b) => [(b.effect as Comp).handler, (b.effect as Comp).state])
        .sort(),
      [['book_priced', 'pending'], ['book_seen', 'pending']],
    )
  } finally {
    await host.close()
  }
})

test('graph writers owe an optional effect only when its plugin opts in', async () => {
  for (let enabled of [undefined, false, 'true', true]) {
    let plugin = pooled({ effects: () => ({}) })
    plugin.vocab = {
      docs: [doc, processDoc, effectDoc, {
        $defs: {
          book_seen: { effect: true, created: ['book'], option: 'notes' },
        },
      }],
    }
    let host = await composing(
      { db: ':memory:', plugins: [{ use: 'shop', with: { notes: enabled } }] },
      ['graph'],
      only({ shop: plugin }),
    )
    try {
      await host.graph.apply([{
        entity: { eid: 'b1' },
        book: { title: 'One' },
      }])
      let rows = await host.graph.read('.effect')
      assertEquals(
        rows.map((b) => (b.effect as Comp).handler),
        enabled === true ? ['book_seen'] : [],
      )
    } finally {
      await host.close()
    }
  }
})

let recovery = await (async () => {
  let ran: string[] = []
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({
      shop: pooled({
        effects: () => ({
          // It reads the row it is handed, as a run always does.
          book_priced: async (event, tx) => {
            let [book] = await tx.get([event.entity.eid])
            ran.push(String((book.book as Comp).title))
          },
        }),
      }),
    }),
  )
  try {
    // Writers record work before any process takes the effects role.
    await host.graph.apply([
      { entity: { eid: 'b1' }, book: { title: 'Spring', price: 12 } },
      { entity: { eid: 'b2' }, book: { title: 'Winter' } },
    ])
    // A previous worker settled Spring; Winter's durable work is still owed.
    let owed = await host.graph.read('.effect.target=b1')
    await detached(host.storage).patch(
      owed.map((b) => ({
        entity: b.entity,
        effect: { state: 'done' },
      })),
    )
    await host.duties(AbortSignal.abort())
    let first = [...ran]
    await host.duties(AbortSignal.abort())
    return { first, next: [...ran] }
  } finally {
    await host.close()
  }
})()
test('a process coming up consumes recorded work and leaves settled work alone', () => {
  assertEquals(recovery.first, ['Winter'])
  assertEquals(recovery.next, ['Winter'])
})

test('an explicit pass runs the retries that are due', async () => {
  let ran: string[] = []
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({
      shop: pooled({
        effects: () => ({
          book_seen: (event) => void ran.push(String(event.entity.eid)),
        }),
      }),
    }),
  )
  try {
    // A host explicitly joins the pool, so what it writes it runs.
    await host.duties(AbortSignal.abort())
    await host.graph.apply([{ entity: { eid: 'b1' }, book: { title: 'One' } }])
    await host.fx.idle()
    assertEquals(ran, ['b1'])
    // The runs, written down and settled — no handler asked for any of this.
    let rows = await host.graph.read('.effect')
    assertEquals(rows, [])
    // A failure that reported, whose backoff has come up. Written as the
    // pool would have written it, so the pass below is the only thing under
    // test.
    await detached(host.storage).patch([{
      entity: { eid: 'r1' },
      effect: {
        handler: 'book_seen',
        target: 'b1',
        comp: 'book',
        kind: 'created',
        state: 'pending',
        attempts: 1,
        error: 'boom',
        next: new Date(Date.now() - 1).toISOString(),
      },
    }])
    ran.length = 0
    // One pass and out: the host works what is owed, then leaves the pool.
    await host.duties(AbortSignal.abort())
    assertEquals(ran, ['b1'])
    // Settled, the run is erased: no row, no grave.
    assertEquals(await host.storage.get(['r1']), [])
  } finally {
    await host.close()
  }
})

test('a pass over some duty roles leaves the others to whoever serves them', async () => {
  let ran: string[] = []
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({
      shop: pooled({
        effects: () => ({
          book_seen: (event) => void ran.push(String(event.entity.eid)),
        }),
      }),
    }),
  )
  try {
    await detached(host.storage).patch([
      { entity: { eid: 'b1' }, book: { title: 'One' } },
      {
        entity: { eid: 'r1' },
        effect: {
          handler: 'book_seen',
          target: 'b1',
          comp: 'book',
          kind: 'created',
          state: 'pending',
          attempts: 0,
        },
      },
    ])
    // The pool is somebody else's: a pass over the other roles leaves it.
    await host.duties(AbortSignal.abort(), ['shop'])
    assertEquals(ran, [])
    await host.duties(AbortSignal.abort(), ['effects'])
    assertEquals(ran, ['b1'])
  } finally {
    await host.close()
  }
})

test('a thread its process ended holds nothing, though the pid it ran in lives on', async () => {
  let ran: string[] = []
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({
      shop: pooled({
        effects: () => ({
          book_seen: (event) => void ran.push(String(event.entity.eid)),
        }),
      }),
    }),
  )
  try {
    // A Worker of this process, as it wrote itself in: a row of its own in
    // this pid, holding a transcript's run and a claimed effect for an hour.
    let thread = crypto.randomUUID()
    let hour = new Date(Date.now() + 3_600_000).toISOString()
    let run = (holder: string) =>
      take(host.graph, 'run/t1', { holder, hold: 3_600_000, gone: host.gone })
    await host.graph.apply([{
      entity: { eid: thread },
      process: { pid: Deno.pid },
    }])
    await run(thread)
    await detached(host.storage).patch([
      { entity: { eid: 'b1' }, book: { title: 'One', price: 1 } },
      {
        entity: { eid: 'r1' },
        effect: {
          handler: 'book_seen',
          target: 'b1',
          comp: 'book',
          kind: 'created',
          state: 'pending',
          attempts: 1,
          lease_owner: thread,
          lease_token: 't1',
          lease_expiry: hour,
        },
      },
    ])
    // Alive, by all anybody can tell.
    assertEquals(await run(host.me), false)
    // Its process ends it where it stands, and writes its ending.
    await host.end(thread, 'interrupted: ended')
    assertEquals(await held(host.graph, 'run/t1'), { name: 'run/t1' })
    let [released] = await host.graph.get(['r1'], ['effect'])
    assertEquals(released.effect, {
      handler: 'book_seen',
      target: 'b1',
      comp: 'book',
      kind: 'created',
      state: 'pending',
      attempts: 1,
    })
    // A renewal that raced its ending takes the run back in its name…
    assertEquals(await run(thread), true)
    // …and is passed at once, as is the effect it claimed.
    assertEquals(await run(host.me), true)
    await host.duties(AbortSignal.abort(), ['effects'])
    assertEquals(ran, ['b1'])
    let ending = crypto.randomUUID(), rival = crypto.randomUUID()
    await host.graph.apply([ending, rival].map((eid) => ({
      entity: { eid },
      process: { pid: Deno.pid },
    })))
    await detached(host.storage).patch([{
      entity: { eid: 'r2' },
      effect: {
        handler: 'book_seen',
        target: 'b1',
        state: 'pending',
        attempts: 1,
        lease_owner: ending,
        lease_token: 'old',
        lease_expiry: hour,
      },
    }])
    let apply = host.graph.apply.bind(host.graph)
    let transferred = false
    host.graph.apply = async (bundles, options) => {
      if (
        !transferred &&
        bundles.some((b) => b.entity.eid == ending && b.exit != null)
      ) {
        transferred = true
        await apply([{
          entity: { eid: 'r2' },
          effect: { lease_owner: rival, lease_token: 'new' },
        }], { trusted: true })
      }
      return apply(bundles, options)
    }
    try {
      await host.end(ending, 'interrupted: handover during ending')
    } finally {
      host.graph.apply = apply
    }
    let [over, transferredRun] = await host.graph.get([ending, 'r2'])
    assertEquals(over.exit, {})
    assertEquals(transferredRun.effect, {
      handler: 'book_seen',
      target: 'b1',
      state: 'pending',
      attempts: 1,
      lease_owner: rival,
      lease_token: 'new',
      lease_expiry: hour,
    })
  } finally {
    await host.close()
  }
})

test('a host reads the letter an id wears, which no plugin registers', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop'] },
    only({ shop }),
  )
  try {
    // Without @yaks/id's keyword the declaration is dropped on load and a
    // component falls back to its own initial — `B-1` for a book that said K.
    assertEquals(prefixes(host.vocab).book, 'K')
  } finally {
    host.close()
  }
})

test('a duty runs while the host is up and stops when it closes', async () => {
  let beats = 0
  let stopped = false
  let host = await compose(
    { db: ':memory:', plugins: [{ use: 'clock', with: { every: 1 } }] },
    only({
      clock: {
        service: {
          service: (_h, options, signal) =>
            new Promise<void>((done) => {
              let timer = setInterval(() => beats++, Number(options.every))
              signal.addEventListener('abort', () => {
                clearInterval(timer)
                stopped = true
                done()
              })
            }),
        },
      },
    }),
  )
  // Composing is not holding: nothing is doing a duty until somebody asks to.
  assertEquals(beats, 0)
  void host.duties()
  let deadline = Date.now() + 5000
  while (!beats && Date.now() < deadline) {
    await new Promise((go) => setTimeout(go, 5))
  }
  assert(beats > 0, 'the duty never ran')
  await host.close()
  assert(stopped, 'closing the host did not let its duty go')
})

test('a signal that has already aborted is one pass and out', async () => {
  let passes = 0
  let host = await compose(
    { db: ':memory:', plugins: ['once'] },
    only({
      once: {
        // The shape every service promises: a pass first, then keep going
        // until the signal says stop.
        service: {
          service: async (_h, _o, signal) => {
            passes++
            while (!signal.aborted) {
              await new Promise((go) => setTimeout(go, 5))
            }
          },
        },
      },
    }),
  )
  try {
    // An explicit pass drains what is overdue and returns without holding
    // a clock beyond that pass.
    await host.duties(AbortSignal.abort())
    assertEquals(passes, 1)
  } finally {
    await host.close()
  }
})

test('a duty that throws is reported, and the host still serves', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', 'broken', ...HTTP] },
    only({
      shop,
      broken: {
        service: {
          service: () => {
            throw new Error('no clock here')
          },
        },
      },
    }),
  )
  try {
    await host.duties(AbortSignal.abort())
    assertEquals(
      await (await serving(host)(new Request('http://x/shop/a'))).text(),
      '/shop/a',
    )
  } finally {
    await host.close()
  }
})

test('a one-shot pass lets every lease go, and a host with no duties takes none', async () => {
  let passes = 0
  let leases = async (duties: boolean) => {
    let host = await compose(
      {
        db: ':memory:',
        plugins: [
          '@yaks/effects',
          '@yaks/process',
          '@yaks/session',
          '@yaks/spawn',
          'once',
        ],
        duties,
      },
      only({
        once: { service: { service: () => Promise.resolve(void passes++) } },
      }),
    )
    try {
      await host.duties(AbortSignal.abort())
      // With nothing to hold, the long-running form has nothing to wait for.
      if (!duties) await host.duties()
      return (await host.graph.read('.lease')).map((b) => b.lease as Comp)
    } finally {
      await host.close()
    }
  }
  let taken = await leases(true)
  assert(taken.length > 0, 'the pass took no lease')
  assertEquals(taken.filter((l) => l.holder), [])
  assertEquals(passes, 1)
  assertEquals(await leases(false), [])
  assertEquals(passes, 1)
})

test('a property that declares its words searched is indexed, and ranked', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', ...HTTP] },
    only({ shop }),
  )
  try {
    await host.graph.apply([
      { entity: { eid: 'b1' }, book: { title: 'the hobbit' } },
      { entity: { eid: 'b2' }, book: { title: 'a history of bread' } },
    ])
    // A bare word on any query line is a match — the store was given the
    // extension, so nothing had to ask for search by name.
    assertEquals(
      (await host.graph.read('hobbit')).map((b) => b.entity.eid),
      ['b1'],
    )
    // And the door lists the ranked tool, which the generic tier only has
    // when the host composed one.
    let said = await serving(host)(
      new Request('http://h/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'search', arguments: { words: 'bread' } },
        }),
      }),
    )
    let reply = await said.json() as {
      result: {
        content: { text: string }[]
        structuredContent: { result: { entity: { eid: string } }[] }
      }
    }
    assertEquals(
      reply.result.structuredContent.result.map((b) => b.entity.eid),
      ['b2'],
    )
    let [hit] = reply.result.structuredContent.result as {
      entity: { eid: string }
      hit: { title: string; kind: string; snippet: string; source: string }
    }[]
    assertEquals(hit.hit.title, 'a history of bread')
    assertEquals(hit.hit.kind, 'book')
    assertEquals(hit.hit.source, 'text')
    assert(hit.hit.snippet.includes('\x01bread\x02'))
    assert(reply.result.content[0].text.includes('*bread*'))
    assert(!reply.result.content[0].text.includes('"hit"'))
  } finally {
    host.close()
  }
})

test('search joins word and meaning results, keeping the marked text', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', 'meaning'] },
    only({
      shop,
      meaning: {
        graph: {
          meaning: () => () =>
            Promise.resolve([
              { entity: 'b1', similarity: 0.9, excerpt: 'a small traveller' },
              { entity: 'b2', similarity: 0.8, excerpt: 'bread over time' },
            ]),
        },
      },
    }),
  )
  try {
    await host.graph.apply([
      { entity: { eid: 'b1' }, book: { title: 'the hobbit' } },
      { entity: { eid: 'b2' }, book: { title: 'a history of bread' } },
    ])
    let found = await host.search!('bread', { limit: 2 })
    assertEquals(found.map((b) => b.entity.eid), ['b2', 'b1'])
    assertEquals((found[0].hit as Comp).source, 'both')
    assertEquals((found[1].hit as Comp).source, 'meaning')
    assertEquals((found[1].hit as Comp).snippet, 'a small traveller')
    assert(String((found[0].hit as Comp).snippet).includes('\x01bread\x02'))
    assertEquals(Object.keys(found[0]).sort(), ['entity', 'hit'])
  } finally {
    host.close()
  }
})

// T-37726: a settle timer that outlived its host fired into a closed store
// and printed a stack about nothing. The host's ending is one fact, and a
// facet that arms a timer hangs it off that fact.
test('a facet hangs its timer off the host ending, and closing cancels it', async () => {
  let late = 0
  let host = await compose(
    { db: ':memory:', plugins: ['settle'] },
    only({
      settle: {
        effects: {
          effects: (h) => {
            let timer = setTimeout(() => late++, 5)
            h.stopping.addEventListener('abort', () => clearTimeout(timer))
            return {}
          },
        },
      },
    }),
  )
  assert(!host.stopping.aborted, 'a host that is up is not stopping')
  await host.close()
  assert(host.stopping.aborted, 'closing the host did not say so')
  await new Promise((go) => setTimeout(go, 25))
  assertEquals(late, 0, 'a timer fired after the database was let go')
})

// Two independently composed hosts share a journal. Composition
// installs their fixture; the case observes commits through their feed.
let journalStore = open(':memory:')
let journalConfig: Config = {
  db: ':memory:',
  plugins: ['shop', { use: '@yaks/journal', with: { every: 5 } }],
}
let journal = () => compose(journalConfig, only({ shop }), { db: journalStore })
let journalHere = await journal()
let journalThere = await journal()

test('a host hears what another host commits to the same store, and not what it commits itself', async () => {
  let here = journalHere, there = journalThere
  try {
    let heard: Bundle[] = []
    let stop = here.feed?.(({ applied }) => void heard.push(...applied.flat()))
    await here.graph.apply([{ entity: { eid: 'mine' }, book: { title: 'A' } }])
    await there.graph.apply([{
      entity: { eid: 'theirs' },
      book: { title: 'B' },
    }])
    await until(() => heard.some((b) => b.entity.eid == 'theirs'))
    assert(!heard.some((b) => b.entity.eid == 'mine'), 'it heard its own')
    stop?.()
  } finally {
    await here.close()
    await there.close()
    journalStore.close()
  }
})

test('an option written {secret} is that secret, read each time it is asked for', async () => {
  let seen: Options | undefined
  let host = await compose(
    {
      db: ':memory:',
      plugins: [
        {
          use: 'mail',
          with: {
            sender: { token: { secret: 'YAK_TEST_TOKEN' } },
            keep: [1, 2],
          },
          // A value on its way to the vault wears @yaks/effects' `provisional`.
        },
        '@yaks/secrets',
        '@yaks/effects',
      ],
    },
    only({
      mail: { graph: { plugins: (_, options) => (seen = options, []) } },
    }),
  )
  try {
    let token = () => (seen!.sender as { token?: string }).token
    assertEquals(seen!.keep, [1, 2])
    // Nothing written: the environment variable of that name, as it is now.
    assertEquals(token(), undefined)
    Deno.env.set('YAK_TEST_TOKEN', 'from-env')
    assertEquals(token(), 'from-env')
    // Written through the graph, it wins — without a restart (T-37699).
    await host.graph.apply([sealed('YAK_TEST_TOKEN', 'hunter2')])
    assertEquals(token(), 'hunter2')
  } finally {
    Deno.env.delete('YAK_TEST_TOKEN')
    await host.close()
  }
})

test('a body kept in the store is still found by its own words', async () => {
  // The index is cut from the words, and a property that says `store: blob`
  // holds an address where its text was. An index raised over the raw column
  // would hold hashes, so the host hands its computed reads to the index the
  // same way it hands them to the store — a search over a long body is what
  // says whether it did.
  let post: VocabDoc = {
    title: 'blog',
    $defs: {
      entity: doc.$defs!.entity,
      created: doc.$defs!.created,
      updated: doc.$defs!.updated,
      post: {
        component: true,
        type: 'object',
        kind: true,
        prefix: 'P',
        properties: {
          title: { type: 'string', search: true },
          body: { type: 'string', store: 'blob', search: true },
        },
      },
    },
  }
  let host = await compose(
    { db: ':memory:', plugins: ['blog', ...HTTP] },
    only({
      blog: {
        vocab: { docs: [post], keywords: [blobKeywords], derived: blobRead },
        graph: { plugins: blobPlugins },
      },
    }),
  )
  try {
    await host.graph.apply([{
      entity: { eid: 'p1' },
      post: { title: 'On lemons', body: 'three lemons and a drizzle of syrup' },
    }])
    let found = await serving(host)(new Request('http://h/query?q=drizzle'))
    let rows = await found.json()
    assertEquals(rows.length, 1)
    assertEquals(rows[0].post.title, 'On lemons')
  } finally {
    host.close()
  }
})

test('web gathers UI facets before building routes, graph does not import them', async () => {
  let seen: string[] = []
  let plugin: Plugged = {
    ...shop,
    ui: { kits, themes },
    routes: {
      routes: (host) => [{
        method: 'GET',
        path: '/dressed',
        handle: () => new Response(Object.keys(host.ui.kits ?? {}).join(',')),
      }],
    },
  }
  let load: Load = (spec, name) => {
    seen.push(`${spec}/${name}`)
    return only({ shop: plugin })(spec, name)
  }
  let config = { db: ':memory:', plugins: [...HTTP, 'shop'] }
  let host = await composing(config, ['graph', 'web'], load)
  try {
    assertEquals(host.ui.kits, kits)
    assertEquals(
      host.anatomy().kits.filter((k) => k.package == 'shop').map((k) => k.name),
      ['base'],
    )
    assertEquals(
      host.anatomy().themes.filter((t) => t.package == 'shop').map((t) =>
        t.name
      ),
      Object.keys(themes),
    )
    let response = await serving(host)(new Request('http://box/dressed'))
    assertEquals(await response.text(), 'base')
    assert(seen.includes('shop/ui'))
  } finally {
    host.close()
  }
  seen.length = 0
  let graph = await composing(config, ['graph'], load)
  try {
    assert(!seen.some((name) => name.endsWith('/ui')))
    assertEquals(graph.ui.kits, {})
  } finally {
    graph.close()
  }
  await assertRejects(
    () =>
      composing(
        config,
        ['graph', 'web'],
        (spec, name) =>
          name == 'ui' && spec == 'shop'
            ? Promise.reject(new SyntaxError('broken UI facet'))
            : load(spec, name),
      ),
    SyntaxError,
    'broken UI facet',
  )
})

test('host anatomy reads before graph readiness and tracks lazy alias runs once', async () => {
  let loads = 0
  let factories = 0
  let captured = false
  let fixture: Plugged = {
    vocab: {
      docs: [{
        ...doc,
        $defs: {
          ...doc.$defs,
          book_list: {
            tool: true,
            noun: 'catalogue',
            verb: 'list',
            description: 'List the catalogue',
            input: {},
          },
        },
      }, owes],
    },
    graph: {
      plugins: (host) => {
        let a = host.anatomy()
        assertEquals(a.scope, 'native')
        assertEquals(a.tools.find((t) => t.name == 'book_list')?.loaded, false)
        assertThrows(() => host.graph)
        captured = true
        factories++
        return [{ name: 'fixture', hooks: { commit: (bundles) => bundles } }]
      },
    },
    tools: {
      runs: () => {
        factories++
        return { catalogue_list: () => [], book_add: () => [] }
      },
    },
  }
  let load: Load = (plugin, name) => {
    if (name == 'tools') loads++
    return only({ shop: fixture })(plugin, name)
  }
  let first = await composing(
    { db: ':memory:', plugins: ['shop'] },
    ['graph'],
    load,
  )
  let second = await composing(
    { db: ':memory:', plugins: ['shop'] },
    ['graph'],
    load,
  )
  try {
    assert(captured)
    assertEquals(loads, 0)
    assertEquals(factories, 2)
    let prior = first.anatomy()
    let declared = prior.tools.find((t) => t.name == 'book_list')!
    assertEquals([declared.declared, declared.loaded, declared.bound], [
      true,
      false,
      false,
    ])
    assertEquals(prior.rules.find((r) => r.name == 'fixture')?.bound, true)
    assertEquals(prior.skills, [])
    assertEquals(prior.observed?.skills, false)
    let run = first.tools.find((t) => t.name == 'book_list')!
    await run.run({ entity: { eid: 'one' } }, first.graph)
    await run.run({ entity: { eid: 'two' } }, first.graph)
    assertEquals(loads, 1)
    assertEquals(factories, 3)
    let after = first.anatomy()
    // The public declaration keeps its identity when joined through noun_verb.
    let loaded = after.tools.find((t) => t.name == 'book_list')!
    assertEquals(loaded.id, declared.id)
    assertEquals([loaded.loaded, loaded.bound], [true, true])
    assertEquals(
      second.anatomy().tools.find((t) => t.name == 'book_list')?.loaded,
      false,
    )
    assertEquals(
      after.facets.find((f) => f.package == 'shop' && f.name == 'tools')
        ?.attempted,
      true,
    )
  } finally {
    await first.close()
    await second.close()
  }
})

test('host anatomy does not replay routes without a hosting handler', async () => {
  let calls = 0
  let host = await composing(
    { db: ':memory:', plugins: ['shop'] },
    ['graph', 'web'],
    only({
      shop: {
        ...shop,
        routes: {
          routes: () => {
            calls++
            return []
          },
        },
      },
    }),
  )
  try {
    assertEquals(calls, 0)
    assertEquals(host.anatomy().routes, [])
    let routes = host.anatomy().facets.find((f) =>
      f.package == 'shop' && f.name == 'routes'
    )!
    assertEquals([routes.attempted, routes.loaded, routes.bound], [
      true,
      true,
      false,
    ])
    host.anatomy()
    assertEquals(calls, 0)
  } finally {
    await host.close()
  }
})

// `yak work` says it is ready only then, and a handover stops the process
// before it, whose workers go with it.
test('a host is roused once each realtime worker is up or failed to start', async () => {
  let up = Promise.withResolvers<void>()
  let rung: string[] = []
  let roused = false
  let host = await compose(
    {
      db: ':memory:',
      plugins: ['shop', 'machine'],
      workers: {
        letters: { realtime: true, plugins: ['shop'] },
        broken: { realtime: true, plugins: [] },
        git: { plugins: [] },
      },
    },
    only({
      shop,
      machine: {
        graph: {
          workers: () => ({
            here: {
              ring: async (worker: string) => {
                rung.push(worker)
                if (worker == 'broken') throw new Error('no such module')
                await up.promise
              },
            },
          }),
        },
      },
    }),
  )
  let doing = host.duties()
  void host.roused.then(() => roused = true)
  try {
    await until(() => rung.length == 2)
    await new Promise((go) => setTimeout(go, 0))
    assertEquals([rung, roused], [['letters', 'broken'], false])
    up.resolve()
    await host.roused
  } finally {
    up.resolve()
    await host.close()
    await doing
  }
})

test('closing waits for service cleanup even with a caller-owned duty signal', async () => {
  let gate = Promise.withResolvers<void>()
  let began = false, stopped = false, cleaned = false, closed = false
  let signal = new AbortController()
  let host = await compose(
    { db: ':memory:', plugins: ['shop', 'clock'] },
    only({
      shop,
      clock: {
        service: {
          service: async (h, _options, signal) => {
            began = true
            await new Promise<void>((done) =>
              signal.aborted
                ? done()
                : signal.addEventListener('abort', () => done(), { once: true })
            )
            stopped = true
            await gate.promise
            await h.graph.apply([{
              entity: { eid: 'cleanup' },
              book: { title: 'finished' },
            }])
            cleaned = true
          },
        },
      },
    }),
  )
  let doing = host.duties(signal.signal)
  try {
    await until(() => began)
    let closing = Promise.resolve(host.close()).then(() => {
      closed = true
    })
    await until(() => stopped)
    assertEquals(closed, false)
    gate.resolve()
    await closing
    await doing
    assertEquals(cleaned, true)
  } finally {
    signal.abort()
    gate.resolve()
    await doing
    if (!closed) await host.close()
  }
})

// Factories see portable storage before query compilation, never box resources.
test('query extensions receive storage capabilities without a driver or state directory', async () => {
  let host = await composing({ db: ':memory:', plugins: ['contract'] }, [
    'graph',
  ], async (_name, part) => {
    await Promise.resolve()
    if (part == 'graph') {
      return {
        extend: (host: import('@yaks/host').Host) => {
          assertEquals('sql' in host, false)
          assertEquals('state' in host, false)
          assert(host.storage.statements)
          assertEquals(host.storage.statements.ownership, 'exclusive')
          assertEquals('extension' in host.storage.statements, false)
          return []
        },
      } as Facets[typeof part]
    }
    return null
  }, { process: false })
  try {
    assertEquals(await host.graph.get(['absent']), [])
  } finally {
    await host.close()
  }
})

// A plugin may own a text clause even when this host also lends full-text search.
let textCompilerHost = await composing({ db: ':memory:', plugins: ['text'] }, [
  'graph',
], async (_plugin, part) => {
  await Promise.resolve()
  if (part == 'vocab') {
    return {
      docs: [{
        $defs: {
          book: {
            component: true,
            type: 'object',
            properties: { title: { type: 'string', search: true } },
          },
        },
      }],
    } as Facets[typeof part]
  }
  if (part == 'graph') {
    return {
      extend: () => [{ name: 'all-books', compile: { text: () => lit(true) } }],
    } as Facets[typeof part]
  }
  return null
}, { process: false })
await textCompilerHost.graph.apply([{
  entity: { eid: 'book' },
  book: { title: 'Dune' },
}])
test('a plugin text compiler takes precedence over the host full-text index', async () => {
  try {
    assertEquals(
      (await textCompilerHost.graph.read('unindexed')).map((b) => b.entity.eid),
      ['book'],
    )
  } finally {
    await textCompilerHost.close()
  }
})

test('compose refuses roles without a graph', async () => {
  await assertRejects(
    () => composing({ db: ':memory:' }, ['web']),
    CallError,
    'its roles include graph',
  )
})

test(
  'an invalid plugin config is refused before any database is opened',
  async () => {
    // A directory nobody can make: opening it first would fail another way.
    await assertRejects(
      () =>
        composing(
          { db: '/proc/absent/graph.db', plugins: ['broken'] },
          ['graph'],
          () => {
            throw new Error('broken plugin import')
          },
        ),
      Error,
      'broken plugin import',
    )
  },
  { tags: ['migration'] },
)

// Compose, stop and close a private host at file load. The timed check sees
// frozen observations only; no database, service or asynchronous work survives.
let drainingProcess = await (async () => {
  let host = await composing(
    { db: ':memory:', plugins: ['m'] },
    ['graph', 'effects'],
    only({ m: { ...shop, vocab: { docs: [doc, processDoc, effectDoc] } } }),
  )
  try {
    let [before] = await host.graph.get([me])
    let initialRoles = Object.freeze([
      ...(before.process as Comp).roles as string[],
    ])
    host.stop()
    await until(async () => {
      let [row] = await host.graph.get([me])
      return JSON.stringify((row.process as Comp).roles) == '["graph"]'
    })
    let [draining] = await host.graph.get([me])
    return Object.freeze({
      initialRoles,
      drainingRoles: Object.freeze([
        ...(draining.process as Comp).roles as string[],
      ]),
      exit: draining.exit,
    })
  } finally {
    await host.close()
  }
})()

test('a draining process stops advertising duties before its graph closes', () => {
  assertEquals(drainingProcess.initialRoles, ['graph', 'effects'])
  assertEquals(drainingProcess.drainingRoles, ['graph'])
  assertEquals(drainingProcess.exit, undefined)
})

let inertWriter = await (async () => {
  let loaded = 0
  let host = await composing(
    { db: ':memory:', plugins: ['shop'] },
    ['graph'],
    only({
      shop: pooled({
        effects: () => {
          loaded++
          return {}
        },
      }),
    }),
  )
  let calls: string[] = []
  host.fx.startup = () => {
    calls.push('startup')
    return Promise.resolve()
  }
  host.fx.work = () => {
    calls.push('work')
    return Promise.resolve(false)
  }
  host.fx.stop = () => {
    calls.push('stop')
    return Promise.resolve()
  }
  try {
    await host.graph.apply([{
      entity: { eid: 'quiet-writer' },
      book: { title: 'Quiet' },
    }])
    await host.duties(AbortSignal.abort())
    host.stop()
  } finally {
    await host.close()
  }
  return { loaded, calls }
})()
test('a graph writer never starts, works or stops its inert effects pool', () => {
  assertEquals(inertWriter.loaded, 0)
  assertEquals(inertWriter.calls, [])
})

// A store a writer opened with a plugin that requires itself, opened again by
// configs without it: at file load, so the timed check sees outcomes only.
let requirement = await (async () => {
  let db = open(':memory:')
  // One declaration, required only under the option that shapes the rows.
  let history: Plugged = {
    graph: { required: (options: Options) => options.versions === true },
  }
  let load = only({ shop, kept: history, lent: history })
  let opening = async (plugins: Config['plugins']) => {
    try {
      let config = { db: ':memory:', plugins }
      await (await composing(config, ['graph'], load, { db })).close()
    } catch (error) {
      return error
    }
  }
  try {
    await opening([
      'shop',
      { use: 'kept', with: { versions: true } },
      { use: 'lent', with: { versions: false } },
    ])
    let refused = await opening(['shop'])
    meta(db).del(`${REQUIRED}kept`)
    return { refused, dropped: await opening(['shop']) }
  } finally {
    db.close()
  }
})()
test('a store refuses a config without a plugin its data requires, naming it, until the requirement is dropped', () => {
  assert(requirement.refused instanceof CallError)
  assertEquals(
    requirement.refused.message.match(/requires (\S+),/)?.[1],
    'kept',
  )
  assertEquals(requirement.dropped, undefined)
})

// The MCP connection a provider's launch configures for its run, as the CLI
// reads it: claude's `--mcp-config` JSON, codex's `-c` TOML keys. A local
// stdio client's environment supplies the identity its HTTP requests send.
let connection = (argv: string[], name: string) => {
  let json = argv[argv.indexOf('--mcp-config') + 1]
  let keys = argv.filter((a, i) => argv[i - 1] == '-c' && a.startsWith('mcp_'))
  let s = argv.includes('--mcp-config')
    ? JSON.parse(json).mcpServers[name]
    : (parseToml(keys.join('\n')).mcp_servers as Record<string, Comp>)[name]
  if (s.command) {
    assertEquals(s.command, 'yak')
    assertEquals(s.args[0], 'mcp')
    let env: Record<string, string> = {
      CLAUDE_CODE_SESSION_ID: 'parent',
      CODEX_THREAD_ID: 'parent',
      AI_AGENT: 'claude-code_agent',
      ...s.env,
    }
    return {
      url: `${s.args[s.args.indexOf('--host') + 1]}/mcp`,
      headers: {
        'x-via': via(
          (name) => env[name],
          '/work/.claude/worktrees/agent-a1b2',
        )!,
      },
    }
  }
  return {
    url: s.url as string,
    headers: (s.headers ?? s.http_headers) as Record<string, string>,
  }
}

test('a spawned run is stamped with its actor from its first MCP call, on either provider', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['shop', '@yaks/session', ...HTTP] },
    only({ shop }),
  )
  try {
    let persona = mint()
    let run = mint()
    // What session_spawn writes: a session working as its persona. The run
    // has made no call and named itself nowhere.
    await host.graph.apply([
      { entity: { eid: persona }, book: { title: 'the persona' } },
      { entity: { eid: run }, session: { id: run, persona } },
    ])
    let job = {
      session: run,
      model: 'selected-model',
      instruction: 'go',
      mcp: { tasks: 'http://localhost/mcp' },
    }
    for (let adapter of [claude, codex]) {
      let { url, headers } = connection(adapter.argv(job), 'tasks')
      let said = await serving(host)(
        new Request(url, {
          method: 'POST',
          headers: {
            ...headers,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'graph_apply',
              arguments: {
                bundles: [{ entity: { eid: '$b' }, book: { title: 'Dune' } }],
              },
            },
          }),
        }),
      )
      assertEquals(said.status, 200)
      await said.text()
    }
    let made = await host.graph.read('.book.title=Dune&?created')
    assertEquals(made.length, 2)
    for (let b of made) {
      let { by, via } = b.created as Comp
      assertEquals([by, via], [persona, run])
    }
  } finally {
    await host.close()
  }
})

test("a call through the tunnel writes as the tunnel's persona through its conversation's session, with only the tools the machine offers", async () => {
  let persona = mint()
  let run = mint()
  let host = await compose(
    {
      db: ':memory:',
      plugins: ['shop', '@yaks/session', ...HTTP, {
        use: '@yaks/tunnel',
        with: { routes: ['/mcp'], tools: ['book_add', 'book_list'], persona },
      }],
    },
    only({ shop }),
  )
  try {
    // One of the machine's own runs, which a request through the tunnel may
    // name and must never speak as.
    await host.graph.apply([
      { entity: { eid: persona }, book: { title: 'the assistant' } },
      { entity: { eid: run }, session: { id: run, persona: mint() } },
    ])
    let ask = async (
      method: string,
      params: Record<string, unknown>,
      headers: Record<string, string> = {},
    ) => (await (await serving(host)(
      new Request('http://h/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    )).json())
    let through = (conversation?: string) => ({
      [HEADER]: '1',
      ...conversation ? { 'x-via': conversation } : {},
    })
    let names = async (headers?: Record<string, string>) => {
      let said = await ask('tools/list', {}, headers)
      if (!said.result) throw new Error(JSON.stringify(said))
      return said.result.tools.map((t: { name: string }) => t.name).sort()
    }
    let add = async (title: string, headers?: Record<string, string>) => {
      let said = await ask('tools/call', {
        name: 'book_add',
        arguments: { title },
      }, headers)
      assertEquals(said.error, undefined)
      let [made] = await host.graph.read(
        line`.book.title=${title}&?created`,
      )
      let { by, via } = made.created as Comp
      return [by, via] as [string | undefined, string]
    }
    let session = async (eid: string) =>
      (await host.graph.get([eid]))[0].session as Comp
    let [first, second] = [mint(), mint()]
    let standing = sessionEid(first, 'tunnel')

    assertEquals(await names(through(first)), ['book_add', 'book_list'])
    assertEquals(await add('Dune', through(first)), [persona, standing])
    assertEquals(await add('Emma', through(first)), [persona, standing])
    assertEquals(await add('Ulysses', through(second)), [
      persona,
      sessionEid(second, 'tunnel'),
    ])
    // The session standing for the conversation says whose it is and where
    // the conversation is kept.
    let stood = await session(standing)
    assertEquals([stood.persona, stood.source], [persona, first])
    // A request through the tunnel naming one of the machine's runs, or
    // none, is still the tunnel's caller.
    assertEquals(await add('Persuasion', through(run)), [
      persona,
      sessionEid(run, 'tunnel'),
    ])
    assertEquals(await add('Middlemarch', through()), [
      persona,
      sessionEid('', 'tunnel'),
    ])
    // A tool off the machine's list is not there to call.
    let refused = await ask('tools/call', {
      name: 'graph_apply',
      arguments: { bundles: [{ entity: { eid: '$b' }, book: {} }] },
    }, through(first))
    assertEquals(
      refused.error.message,
      'Tool graph_apply not found\nTry book_add, book_list. Call tools/list for the full list.',
    )

    // A request that did not come through the tunnel is offered every tool
    // and names its own run, as it always did.
    assert((await names()).includes('graph_apply'))
    assertEquals(await add('Walden', { 'x-via': run }), [
      (await session(run)).persona,
      run,
    ])
    let [by, via] = await add('Hamlet')
    assertEquals(by, undefined)
    assertEquals((await session(via)).fallback, true)
  } finally {
    await host.close()
  }
})

test("what a machine opens to its owner's Operator, no app in the space reaches through the tunnel", async () => {
  let [operator, everyone] = [mint(), mint()]
  let host = await compose(
    {
      db: ':memory:',
      plugins: ['shop', '@yaks/session', ...HTTP, {
        use: '@yaks/tunnel',
        with: {
          routes: ['/shop/*'],
          persona: everyone,
          callers: {
            operator: {
              routes: ['/mcp'],
              tools: ['book_add'],
              persona: operator,
            },
          },
        },
      }],
    },
    only({ shop }),
  )
  try {
    await host.graph.apply([
      { entity: { eid: operator }, book: { title: 'the Operator' } },
      { entity: { eid: everyone }, book: { title: 'an app' } },
    ])
    // A request through the tunnel, from the caller the platform names.
    let sent = (path: string, word?: string, body?: unknown) =>
      serving(host)(
        new Request(`http://h${path}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            'content-type': 'application/json',
            [HEADER]: '1',
            ...word ? { [CALLER]: word } : {},
          },
          body: body ? JSON.stringify(body) : undefined,
        }),
      )
    let call = (word?: string) =>
      sent('/mcp', word, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'book_add', arguments: { title: `by ${word}` } },
      })
    for (let word of ['app', 'connector', undefined]) {
      let refused = await call(word)
      assertEquals(refused.status, 403, `${word}`)
      await refused.body?.cancel()
      // What the machine opened to everyone still answers each of them.
      assertEquals(await (await sent('/shop/mail', word)).text(), '/shop/mail')
    }
    assertEquals((await (await call('operator')).json()).error, undefined)
    // Only the Operator's call wrote, as the persona the machine names for it.
    let made = (await host.graph.read('.book&?created'))
      .map((b) => [(b.book as Comp).title, (b.created as Comp).by])
      .filter(([title]) => String(title).startsWith('by '))
    assertEquals(made, [['by operator', operator]])
  } finally {
    await host.close()
  }
})

test("a request through the tunnel that the platform says is its owner's own act writes as the machine's person through its process, and anybody else's is refused", async () => {
  let [persona, person, owner] = [mint(), mint(), mint()]
  let host = await compose(
    {
      db: ':memory:',
      person,
      plugins: ['shop', '@yaks/session', ...HTTP, {
        use: '@yaks/tunnel',
        with: {
          callers: {
            operator: { routes: ['/mcp'], tools: ['book_add'], persona, owner },
          },
        },
      }],
    },
    only({ shop }),
  )
  try {
    let add = (title: string, headers: Record<string, string>) =>
      serving(host)(
        new Request('http://h/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'book_add', arguments: { title } },
          }),
        }),
      )
    let conversation = mint()
    let through = {
      [HEADER]: '1',
      [CALLER]: 'operator',
      'x-via': conversation,
    }
    let stamped = async (title: string) => {
      let [made] = await host.graph.read(
        line`.book.title=${title}&?created`,
      )
      let { by, via } = (made?.created ?? {}) as Comp
      return [by, via]
    }
    // Their own words: by the machine's person, and through no session.
    await (await add('Dune', { ...through, [BY]: owner })).text()
    assertEquals(await stamped('Dune'), [person, host.me])
    assertEquals((await host.graph.get([host.me]))[0]?.session, undefined)
    // The same conversation's assistant is still the persona.
    await (await add('Emma', through)).text()
    assertEquals(await stamped('Emma'), [
      persona,
      sessionEid(conversation, 'tunnel'),
    ])
    // Nobody else's act is the owner's, and no request outside the tunnel
    // names a person this way.
    let other = await add('Ulysses', { ...through, [BY]: mint() })
    assertEquals(other.status, 403)
    await other.text()
    assertEquals(await host.graph.read('.book.title=Ulysses'), [])
    await (await add('Walden', { [BY]: owner })).text()
    assertEquals((await stamped('Walden'))[0], undefined)
  } finally {
    await host.close()
  }
})

test("a tunnel's caller is told the persona it writes as, composed, before the server's own instructions", async () => {
  let [persona, person, owner] = [mint(), mint(), mint()]
  let host = await compose(
    {
      db: ':memory:',
      person,
      plugins: [
        'shop',
        '@yaks/doc',
        '@yaks/persona',
        '@yaks/session',
        ...HTTP,
        {
          use: '@yaks/tunnel',
          with: {
            callers: {
              operator: {
                routes: ['/mcp'],
                tools: ['book_list'],
                persona,
                owner,
              },
            },
          },
        },
      ],
    },
    only({ shop }),
  )
  try {
    await host.graph.apply([{
      entity: { eid: persona },
      doc: { title: 'the assistant', body: 'Tend the asks.' },
      persona: {},
    }])
    let told = async (headers: Record<string, string> = {}) =>
      String(
        (await (await serving(host)(
          new Request('http://h/mcp', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-06-18',
                capabilities: {},
                clientInfo: { name: 't', version: '1' },
              },
            }),
          }),
        )).json()).result.instructions ?? '',
      )
    let worn = await wear(host.graph.storage, host.graph.vocab)(persona)
    let text = voice(host.graph.vocab)(worn!).trim()
    let own = await told()
    assertEquals(own.includes('Tend the asks.'), false)
    let operator = { [HEADER]: '1', [CALLER]: 'operator' }
    assertEquals(await told(operator), [text, own].join('\n\n'))
    assert(text.includes('Tend the asks.'))
    // The owner's own act through the tunnel writes as no persona.
    assertEquals(await told({ ...operator, [BY]: owner }), own)
  } finally {
    await host.close()
  }
})

test('a host warms what its routes make early first, and the rest once each has settled', async () => {
  let order: string[] = []
  let page = Promise.withResolvers<void>()
  let host = await compose({ db: ':memory:', plugins: [] }, undefined, {
    warm: () => Promise.resolve(void order.push('workers')),
  })
  try {
    host.early!(() => (order.push('page'), page.promise))
    host.early!(() => (order.push('script'), Promise.reject(new Error('no'))))
    let warmed = host.warm!()
    assertEquals(host.warm!(), warmed)
    await Promise.resolve()
    assertEquals(order, ['page', 'script'])
    page.resolve()
    await warmed
    host.early!(() => (order.push('late'), Promise.resolve()))
    assertEquals(order, ['page', 'script', 'workers', 'late'])
  } finally {
    await host.close()
  }
})

test("the page's keyed write is received in the host's write log, once", async () => {
  let person = mint()
  let host = await composing(
    { db: ':memory:', person, plugins: ['@yaks/kernel', ...HTTP, '@yaks/web'] },
    ['graph', 'web'],
  )
  try {
    let key = `outbox:${mint()}`
    let send = () =>
      serving(host)(
        new Request('http://h/web/apply', {
          method: 'POST',
          headers: { 'idempotency-key': key },
          body: JSON.stringify([{ entity: { eid: 'w1' }, completed: {} }]),
        }),
      )
    let first = await send()
    assertEquals(first.status, 200)
    let [done] = await first.json()
    assertEquals(done.completed.by, person)
    // A resend under its key is told what the first send was told.
    assertEquals((await (await send()).json())[0].completed, done.completed)
  } finally {
    await host.close()
  }
})

// Two graphs of one vocabulary, composed once when the file loads.
let pair = await (async () => {
  let at = () =>
    composing({ db: ':memory:', plugins: ['shop'] }, ['graph'], only({ shop }))
  let one = await at(), two = await at()
  await one.close()
  await two.close()
  return [one.vocab === two.vocab, one.derived === two.derived]
})()
test('two graphs of one vocabulary share its read overrides', () => {
  assertEquals(pair, [true, true])
})

test('a plugin that will not load creates no database', async () => {
  // A directory held in memory, where opening the database would make one.
  let at = memory()
  await assertRejects(
    () =>
      composing(
        { db: `${at}/absent/graph.db`, plugins: ['broken'] },
        ['graph'],
        () => {
          throw new Error('broken plugin import')
        },
      ),
    Error,
    'broken plugin import',
  )
  assertThrows(() => disk.statSync(`${at}/absent`), disk.errors.NotFound)
})
