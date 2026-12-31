/// <reference lib="deno.ns" />
// The command's own words at their pure seam: `ask` is a function that records
// what it was asked, so nothing here opens a socket. What is proven is what the
// line adds to the tool: a dry run is `check` on the call, and a sign-out ends
// the token rather than only forgetting it.

import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { line } from '@yaks/query'
import { mint } from '@yaks/graph/mint'
import { human } from '@yaks/id'
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Reads } from './args.ts'
import { cli, GLOBALS } from './run.ts'
import { cached, remember, tokenFor } from './store.ts'
import { init, own, rename, TOOLS, YAK } from './main.ts'
import { compose } from './host.ts'
import { refreshed, starter } from './init.ts'
import type { Schema } from './tool.ts'

type Call = { name: string; arguments: Record<string, unknown> }

// One line aimed at a door that lists `graph_apply` and answers anything, or
// refuses every call when `refusing`. Its environment names only `YAKS_HOME`,
// a scratch directory the tool list and any `token` are kept in and this test
// takes away with it: no `HOME`, `YAK_CONFIG` or `YAKS_HOST`, so the line opens
// no graph of its own whatever this box keeps.
let ran = async (
  argv: string[],
  o: { token?: string; refusing?: boolean; reads?: Reads } = {},
): Promise<{ calls: Call[]; said: string[]; kept: string | null }> => {
  let home = memory()
  let calls: Call[] = []
  let said: string[] = []
  await cli(own, {
    ...YAK,
    argv,
    env: (name) =>
      name == 'YAKS_HOME' ? home : name == 'YAKS_TOKEN' ? o.token : undefined,
    host: 'yaks.test',
    reads: o.reads ?? { file: () => '', stdin: () => '' },
    out: (l) => said.push(l),
    note: (l) => said.push(l),
    ask: (method, params) => {
      if (method == 'tools/list') {
        return Promise.resolve({ tools: [{ name: 'graph_apply' }] })
      }
      if (method == 'initialize') {
        return Promise.resolve({ protocolVersion: '2025-06-18' })
      }
      calls.push(params as Call)
      return o.refusing
        ? Promise.reject(new Error('no tool grant'))
        : Promise.resolve({ content: [{ type: 'text', text: 'Revoked.' }] })
    },
  })
  return {
    calls,
    said,
    kept: await tokenFor('yaks.test', home, { env: () => undefined }),
  }
}

let bundles = '[{"entity":{"eid":"$a"},"doc":{"title":"One"}}]'

test('--version and version print the @yaks/cli release, and ask nothing', async () => {
  let release = (await import('./package.json', { with: { type: 'json' } }))
    .default.version
  for (let argv of [['--version'], ['version']]) {
    let { calls, said } = await ran(argv)
    assertEquals([said, calls], [[release], []])
  }
})

test('a dry run is the tool’s check, and nothing else moves', async () => {
  let { calls: [dry] } = await ran([
    'apply',
    '--bundles',
    bundles,
    '--dry-run',
  ])
  assertEquals(dry.name, 'graph_apply')
  assertEquals(dry.arguments.check, true)
  assert(Array.isArray(dry.arguments.bundles))
  let { calls: [wet] } = await ran(['apply', '--bundles', bundles])
  assertEquals(wet.arguments.check, undefined)
})

// `yak apply <path>` reads the file; `@path` and `-` are read before the
// command runs, so their text arrives as the bundles themselves.
test('apply reads a path, an @file and stdin as the same bundles', async () => {
  let reads: Reads = {
    file: (path) => {
      if (path != 'one.ndjson') throw new io.errors.NotFound(path)
      return '{"doc":{"title":"One"}}\n{"doc":{"title":"Two"}}\n'
    },
    stdin: () => '[{"doc":{"title":"One"}},{"doc":{"title":"Two"}}]',
  }
  let want = [{ doc: { title: 'One' } }, { doc: { title: 'Two' } }]
  for (let argv of [['one.ndjson'], ['@one.ndjson'], ['-'], []]) {
    let { calls } = await ran(['apply', ...argv], { reads })
    assertEquals(calls.map((c) => c.arguments.bundles), [want], argv.join())
  }
})

test('apply on a path that is not there says so, and applies nothing', async () => {
  let { calls, said } = await ran(['apply', 'absent.ndjson'], {
    reads: {
      file: (path) => {
        throw new io.errors.NotFound(path)
      },
      stdin: () => '',
    },
  })
  assertEquals([calls, said], [[], ['yak apply: no file at absent.ndjson']])
})

test('a new graph keeps versions, and a rewritten config keeps its own journal line', () => {
  let journal = (plugins: unknown[] = []) =>
    plugins.filter((p) => JSON.stringify(p).includes('@yaks/journal'))
  let versions = { use: '@yaks/journal', with: { versions: true } }
  assertEquals(journal(starter('p').plugins), [versions])
  for (
    let was of ['@yaks/journal', { use: '@yaks/journal', with: { every: 9 } }]
  ) {
    let { config } = refreshed({ db: 'g.db', person: 'p', plugins: [was] })
    assertEquals(journal(config.plugins), [was])
  }
})

// `init` starts a graph where there was none: a config that opens, naming a
// person the graph holds, whose name is the first task, T-1, filed to them to
// confirm, and `name` renames. A second `init` on the same path is refused and
// leaves the first alone; `init --force` rewrites it, keeping graph and person
// and saving the old one beside it.
test('init writes a config whose graph knows its person', async () => {
  let dir = memory()
  let path = `${dir}/yak.json`
  let said: string[] = []
  // The machine `init` and `name` reach: its graph in memory, its git unnamed.
  let host = await compose({ ...starter(mint()), db: ':memory:' }, ['graph'])
  let machine = {
    open: () => Promise.resolve(host),
    whose: () => Promise.resolve(undefined),
  }
  let c = {
    config: path,
    out: (line: string) => void said.push(line),
    note: () => {},
  }
  assertEquals(await init({}, c, machine), 0)
  let first = io.readTextFileSync(path)
  let { person } = JSON.parse(first)
  let [task] = await host.graph.read(line`.task&.filed.assignee=${person}`)
  assertEquals(human(host.vocab)(task), 'T-1')
  assertEquals(await rename({ name: 'Ada' }, c, machine), 0)
  let [me] = await host.graph.read(line`.entity.eid=${person}&.person&.doc`)
  assertEquals((me?.doc as { title?: string } | undefined)?.title, 'Ada')
  await host.close()
  assertEquals(await init({}, c, machine), 1)
  assertEquals(io.readTextFileSync(path), first)
  let older = { ...JSON.parse(first), db: 'mine.db', port: 9 }
  io.writeTextFileSync(path, JSON.stringify(older))
  said.length = 0
  assertEquals(await init({ force: true }, c, machine), 0)
  let now = JSON.parse(io.readTextFileSync(path))
  assertEquals([now.person, now.db, now.port], [
    person,
    'mine.db',
    undefined,
  ])
  assertEquals(said.includes('Replaced port: dropped 9'), true)
  let [saved] = [...io.readDirSync(dir)]
    .filter((e) => e.name.startsWith('yak.json.'))
  assertEquals(
    JSON.parse(io.readTextFileSync(`${dir}/${saved.name}`)),
    older,
  )
})

// A host a release has moved on from what this machine cached: its `connect`
// now takes `asks`, which the cached schema lacks, and its `about` names
// roster v2 where the cache is stamped `version`. What comes back is every
// exit code, every method and tool asked, and the cache after the lines ran.
let moved = async (version: string | undefined, lines: string[][]) => {
  let home = memory()
  let connect = (...props: string[]) => ({
    name: 'connect',
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(props.map((p) => [p, { type: 'object' }])),
    },
  })
  let tools = [{ name: 'about' }, connect('name', 'asks')]
  let about = {
    content: [{ type: 'text', text: 'roster v2' }],
    structuredContent: {
      result: [{
        entity: { eid: '$said' },
        output: { value: { roster: { version: 'v2' } } },
      }],
    },
  }
  let asked: string[] = []
  let old = [{ name: 'about' }, connect('name')]
  await remember('yaks.test', { version, tools: old }, home)
  let codes = []
  for (let argv of lines) {
    codes.push(
      await cli(own, {
        ...YAK,
        argv,
        env: (name) => name == 'YAKS_HOME' ? home : undefined,
        host: 'yaks.test',
        reads: { file: () => '', stdin: () => '' },
        out: () => {},
        note: () => {},
        ask: (method, params) => {
          let name = (params as { name?: string } | undefined)?.name
          asked.push(name ?? method)
          if (method == 'tools/list') return Promise.resolve({ tools })
          if (method != 'tools/call') return Promise.resolve({})
          return Promise.resolve(
            name == 'about'
              ? about
              : { content: [{ type: 'text', text: 'ok' }] },
          )
        },
      }),
    )
  }
  let now = await cached('yaks.test', home)
  let asks = now?.tools.find((t) => t.name == 'connect')?.inputSchema
    ?.properties?.asks
  return { codes, asked, version: now?.version, asks: !!asks }
}

test('a cached schema that lacks an argument is listed again before the line is refused', async () => {
  assertEquals(
    await moved('v1', [['connect', '--asks', '{}'], [
      'connect',
      '--asks',
      '{}',
    ]]),
    {
      codes: [0, 0],
      asked: ['initialize', 'tools/list', 'connect', 'connect'],
      version: undefined,
      asks: true,
    },
  )
})

test('an about that does not confirm the cached list lists again, stamped', async () => {
  // Stamped with another version, or with none: either may be any release.
  for (let version of ['v1', undefined]) {
    assertEquals(await moved(version, [['about'], ['about']]), {
      codes: [0, 0],
      asked: ['about', 'initialize', 'tools/list', 'about'],
      version: 'v2',
      asks: true,
    })
  }
})

test('help --global prints every global option from its schema', async () => {
  let { said } = await ran(['help', '--global'])
  let page = said.join('\n')
  for (let [name, p] of Object.entries(GLOBALS.properties)) {
    let row = page.split('\n').find((l) => l.includes(`--${name}`))
    assert(row, `${name} is missing from:\n${page}`)
    assert(row.includes(p.description!.split(' ')[0]), row)
  }
})

test('a description names only flags its command or the program takes', () => {
  for (let t of TOOLS) {
    let props = ((t.inputSchema ?? {}) as Schema).properties ?? {}
    let prose = [
      t.description,
      ...Object.values(props).map((p) => p.description),
    ]
      .join(' ')
    for (let [, flag] of prose.matchAll(/(?<![\w-])--([a-z][\w-]*)/g)) {
      assert(
        Object.hasOwn(props, flag) || Object.hasOwn(GLOBALS.properties, flag),
        `${t.name} names --${flag}, which it does not take`,
      )
    }
  }
})

test('yak lists the host from the list kept on disk, and asks it nothing', async () => {
  let home = memory()
  let asked: string[] = []
  let said: string[] = []
  let page = async () => {
    said = []
    await cli(own, {
      ...YAK,
      argv: [],
      env: (name) => name == 'YAKS_HOME' ? home : undefined,
      host: 'yaks.test',
      out: (l) => said.push(l),
      note: (l) => said.push(l),
      ask: (method) => (asked.push(method), Promise.resolve({ tools: [] })),
    })
    return said.join('\n')
  }
  // No list kept: the host's heading says how to sign in.
  let none = await page()
  assert(
    none.includes('\nyaks.test (not signed in: yak auth yaks.test)\n'),
    none,
  )
  await remember('yaks.test', {
    nouns: Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => ['noun' + i, 'Does a thing.']),
    ),
    tools: Array.from({ length: 200 }, (_, i) => ({
      name: `noun${i % 20}_verb_${i}`,
      description: 'Does a thing. '.repeat(20),
    })),
  }, home)
  let lines = (await page()).split('\n')
  assert(lines.includes('yaks.test (signed in)'), lines.join('\n'))
  assertEquals(lines.filter((l) => /^ {2}noun\d+ /.test(l)).length, 20)
  assert(lines.length < 70, `${lines.length} lines`)
  assertEquals(lines.filter((l) => l.length > 80), [])
  assertEquals(asked, [])
})

test('a list cached before the server sent its group lines is listed again once', async () => {
  let home = memory()
  let asked: string[] = []
  let ask = (
    method: string,
  ) => (asked.push(method),
    Promise.resolve(
      method == 'tools/list'
        ? { tools: [], nouns: { space: 'Spaces.' } }
        : { tools: [] },
    ))
  await remember('yaks.test', { tools: [] }, home)
  for (let _ of [1, 2]) {
    await cli(own, {
      ...YAK,
      argv: [],
      env: (name) => name == 'YAKS_HOME' ? home : undefined,
      host: 'yaks.test',
      out: () => {},
      note: () => {},
      ask,
    })
  }
  assertEquals(asked.filter((m) => m == 'tools/list').length, 1)
})

test('yak completion prints a script whose callback answers from the lists in hand', async () => {
  let { said } = await ran(['completion', 'bash'])
  assert(said.join('\n').includes('yak complete "$line"'))
  assertEquals((await ran(['complete', 'yak compl'])).said, ['completion'])
  assertEquals((await ran(['complete', 'yak completion '])).said, [
    'bash\nfish\nzsh',
  ])
  // The callback is typed by the script, not a person: the page leaves it out.
  let page = (await ran([])).said.join('\n')
  assert(page.includes('completion'))
  assert(!/^\s+complete\s/m.test(page))
  // Nothing was asked of the host for any of it.
  assertEquals((await ran(['complete', 'yak graph_'])).calls, [])
})
