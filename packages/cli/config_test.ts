import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import { Usage } from './args.ts'
import { aimed } from './run.ts'
import { childPath, configPath, OWN_CONFIG, read } from './config.ts'

// An environment of exactly these variables. The process's own is shared by
// every test running beside this one, so none is ever set.
let envOf = (vars: Record<string, string>) => (name: string) => vars[name]

test('a line says where it runs: a config it opens, or a door it talks to', () => {
  // A home with no graph of its own, so a case that means "nothing said" is
  // not answered by the box this test runs on.
  let bare = memory()
  let env = envOf({ HOME: bare })
  // Nothing said: the platform this command came with.
  assertEquals(aimed({}, 'yaks.app', env), {
    host: 'yaks.app',
    unplaced: true,
  })
  // A config is a file this process opens; the door comes back too, because
  // it is also the name a bearer is kept under.
  assertEquals(aimed({ config: 'yak.json' }, 'yaks.app', env), {
    config: 'yak.json',
    host: 'yaks.app',
  })
  assertEquals(aimed({ host: 'graph.test' }, 'yaks.app', env), {
    host: 'graph.test',
  })
  // Two places named is a line that means two things.
  assertThrows(
    () => aimed({ host: 'graph.test', config: 'yak.json' }, 'yaks.app', env),
    Usage,
  )
  // The environment says the same two things, and the line beats either.
  // One found in the environment is only first in the order: a word its
  // graph lacks goes onward, to the host.
  env = envOf({ YAK_CONFIG: '/srv/yak.json', HOME: bare })
  assertEquals(aimed({}, 'yaks.app', env), {
    config: '/srv/yak.json',
    host: 'yaks.app',
    onward: true,
  })
  assertEquals(aimed({ host: 'graph.test' }, 'yaks.app', env), {
    host: 'graph.test',
  })
  // $YAKS_HOST is a graph this box cannot open, so it wins over a config it
  // did not name on the line.
  env = envOf({
    YAKS_HOST: 'graph.test',
    YAK_CONFIG: '/srv/yak.json',
    HOME: bare,
  })
  assertEquals(aimed({}, 'yaks.app', env), { host: 'graph.test' })
  assertEquals(aimed({ config: 'yak.json' }, 'yaks.app', env), {
    config: 'yak.json',
    host: 'yaks.app',
  })
})

test('a box that keeps a graph of its own is where a bare line runs', () => {
  let home = memory()
  let own = `${home}/${OWN_CONFIG}`
  let env = envOf({ HOME: home })
  // Nothing there is nothing said.
  assertEquals(configPath(undefined, env), undefined)
  assertEquals(aimed({}, 'yaks.app', env), {
    host: 'yaks.app',
    unplaced: true,
  })
  io.mkdirSync(own.slice(0, own.lastIndexOf('/')), { recursive: true })
  io.writeTextFileSync(own, '{"db": "./yak.db"}')
  assertEquals(configPath(undefined, env), own)
  assertEquals(aimed({}, 'yaks.app', env), {
    config: own,
    host: 'yaks.app',
    onward: true,
  })
  // And everything said still beats it.
  assertEquals(aimed({ host: 'graph.test' }, 'yaks.app', env), {
    host: 'graph.test',
  })
  assertEquals(configPath('/srv/yak.json', env), '/srv/yak.json')
  assertEquals(
    configPath(undefined, envOf({ YAK_CONFIG: '/srv/yak.json', HOME: home })),
    '/srv/yak.json',
  )
})

test("a child's config is its kind's, over a graph of its own", () => {
  let dir = memory()
  let path = `${dir}/yak.json`
  let write = (plugins: unknown[]) =>
    io.writeTextFileSync(
      path,
      JSON.stringify({
        db: 'meta.db',
        person: 'ada',
        port: 9,
        plugins,
        stacks: { app: { plugins: ['@yaks/doc'] } },
      }),
    )
  write([])
  let child = read(childPath(path, 'app', 'a/b'))
  assertEquals(
    [child.db, child.person, child.port, child.plugins],
    [`${dir}/stacks/app/a%2Fb/graph.db`, 'ada', undefined, ['@yaks/doc']],
  )
  write([{ use: '@yaks/sqlite', with: { stacks: './kids' } }])
  assertEquals(
    read(childPath(path, 'app', 'a')).db,
    `${dir}/kids/app/a/graph.db`,
  )
  assertThrows(
    () => read(childPath(path, 'shop', 'a')),
    Error,
    'no stacks.shop',
  )
})

test('a plugin named by path is the same one in plugins and in a worker', () => {
  let dir = memory()
  let path = `${dir}/yak.json`
  io.writeTextFileSync(
    path,
    JSON.stringify({
      plugins: ['./slow'],
      workers: {
        chores: { realtime: true, plugins: ['./slow', { use: './post' }] },
      },
    }),
  )
  let { plugins, workers } = read(path)
  let { realtime, plugins: [slow, post] } = workers!.chores
  assertEquals([realtime, slow], [true, plugins![0]])
  assertEquals(post, { use: String(slow).replace('slow', 'post') })
})
