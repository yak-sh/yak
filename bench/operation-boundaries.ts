/** Operations whose far side is another process or yaks.app, with that side
 * stood in for in this process, so a figure is what the box adds around it.
 * `code sync` is handed canned `git` and `deno doc` answers over real files.
 * `admin fee` is the pilot for the admin tools, which share its account and
 * request path: its `fetch` is answered here and no request leaves.
 * `land` and `restart` decide against a `git` and a `systemctl` that answer
 * at once, many times a sample so there is something to time: what they time is
 * the deciding, never Git, a push or a unit starting.
 * `serve ready` composes a host over a populated graph and answers its first
 * request, with modules already loaded and no page to bundle. */
import { mint } from '@yaks/graph'
import { integrationEid } from '@yaks/connections/identity'
import { secretEid } from '@yaks/secrets'
import { codeSync } from '../packages/code/tools.ts'
import { land, type Run as Git } from '../packages/git/land.ts'
import { restart } from '../packages/cli/restart.ts'
import type { Run } from '../packages/code/sync.ts'
import { compose } from '../packages/cli/host.ts'
import { read } from '../packages/cli/config.ts'
import { includes, open, timed } from './operation-host.ts'
import { PERSON, SESSION } from './operation-corpus.ts'

export let BOUNDARY_NAMES = [
  'handler/code-sync',
  'connector/admin-fee',
  'host/serve-ready',
  'handler/land',
  'handler/restart',
]

let MODULES = 100
let DECISIONS = 100

// A branch one commit ahead of a base that has not moved.
let git: Git = (args) => {
  let said: Record<string, string> = {
    'rev-parse --show-toplevel': '/work',
    'symbolic-ref -q --short HEAD': 'work',
    'worktree list --porcelain': 'worktree /repo\nbranch refs/heads/main\n\n' +
      'worktree /work\nbranch refs/heads/work\n',
    'rev-parse --path-format=absolute --git-common-dir': '/repo/.git',
    'rev-parse HEAD': 'sha',
    'rev-parse --abbrev-ref main@{u}': 'origin/main',
  }
  let out = said[args.join(' ')] ?? ''
  return Promise.resolve({ ok: true, code: 0, out, err: '' })
}
let quiet = () => Promise.resolve({ ok: true, code: 0, out: '', err: '' })
let landing = () =>
  land({
    cwd: '/work',
    run: git,
    format: quiet,
    lock: quiet,
    hold: () => Promise.resolve(() => {}),
    write: () => {},
  })

// A box running two workers and a web, each on older code.
let units = ['yak-work@old', 'yak-work@older', 'yak-web@old']
  .map((unit) => `${unit}.service loaded active running ${unit}\n`).join('')
let restarting = () =>
  restart({
    runtimeDir: '/runtime/',
    lock: () =>
      Promise.resolve({
        read: () => Promise.resolve(''),
        write: () => Promise.resolve(),
        close: () => {},
      }),
    systemctl: '/fake/systemctl',
    run: (_command, args) =>
      Promise.resolve({
        code: 0,
        stdout: args.includes('list-units') ? units : '',
        stderr: '',
      }),
    ready: () => Promise.resolve(true),
    stale: () => Promise.resolve('code differs'),
    now: () => 0,
    sleep: () => Promise.resolve(),
  })

let repeated = (decide: () => Promise<unknown>) => async () => {
  let said: unknown
  for (let i = 0; i < DECISIONS; i++) said = await decide()
  return JSON.stringify(said)
}

// A checkout of small modules, each importing the one before it, and the two
// commands a sync asks of it.
let checkout = async (root: string): Promise<Run> => {
  await Deno.mkdir(`${root}/.git`, { recursive: true })
  await Deno.mkdir(`${root}/src`)
  await Deno.writeTextFile(
    `${root}/deno.json`,
    JSON.stringify({ name: '@operation/fixture', version: '1.0.0' }),
  )
  let paths = Array.from({ length: MODULES }, (_, i) => `src/m${i}.ts`)
  for (let [i, path] of paths.entries()) {
    await Deno.writeTextFile(
      `${root}/${path}`,
      `/** Module ${i}. */\nimport './m${Math.max(0, i - 1)}.ts'\n` +
        `export let value${i} = () => ${i}\n`,
    )
  }
  let listed = ['deno.json', ...paths]
    .map((path) => `100644 0 0\t${path}\0`).join('')
  let node = (path: string) => {
    let url = `file://${root}/${path}`
    let name = `value${path.match(/\d+/)![0]}`
    let location = { filename: url, line: 3 }
    let declarations = [
      { location, declarationKind: 'export', kind: 'function' },
    ]
    return [url, { symbols: [{ name, declarations }] }]
  }
  return (cmd, args) => {
    let out = cmd == 'deno'
      ? JSON.stringify({
        nodes: Object.fromEntries(args.slice(3).map(node)),
      })
      : args[0] == 'ls-files'
      ? listed
      : `${root}\n${root}/.git\n`
    return Promise.resolve({ ok: true, out, err: '' })
  }
}

let answered = async <T>(body: unknown, ask: () => Promise<T>): Promise<T> => {
  let wire = globalThis.fetch
  globalThis.fetch = () => Promise.resolve(Response.json(body))
  try {
    return await ask()
  } finally {
    globalThis.fetch = wire
  }
}

export async function measure(args: string[] = []) {
  let box = await open(['@yaks/file', '@yaks/git', '@yaks/code', '@yaks/admin'])
  let { graph, dir, path, connector } = box
  let served: Awaited<ReturnType<typeof compose>> | undefined
  try {
    let root = `${await Deno.realPath(dir)}/checkout`
    await Deno.mkdir(root)
    let run = await checkout(root)
    let account = 'me@operation.invalid'
    await graph.apply([
      {
        entity: { eid: integrationEid('yaks.app') },
        integration: { name: 'yaks.app', hosts: ['yaks.app'] },
      },
      {
        entity: { eid: secretEid(`connection:${account}`) },
        connection: { owner: PERSON, integration: 'yaks.app', account },
        secret: { name: `connection:${account}`, value: mint() },
      },
    ])
    let sync = () => codeSync(graph, root, { full: true, run })
    await sync()
    return await timed([
      {
        name: 'handler/code-sync',
        run: sync,
        verify: (said) => includes(said, `${MODULES} exports`),
      },
      {
        name: 'connector/admin-fee',
        run: () =>
          answered(
            { bps: 250, rate: '2.5%' },
            () => connector('admin_fee', {}),
          ),
        verify: (said) => includes(said, '250 bps'),
      },
      {
        name: 'host/serve-ready',
        run: async () => {
          served = await compose(read(path), ['graph', 'web'])
          let answer = await served.handler!(
            new Request('http://127.0.0.1/who', {
              headers: { 'x-via': SESSION },
            }),
          )
          return `${answer.status} ${await answer.text()}`
        },
        verify: async (said) => {
          await served?.close()
          served = undefined
          includes(said, '200')
        },
      },
      {
        name: 'handler/land',
        run: repeated(landing),
        verify: (said) => includes(said, '"landed":"sha"'),
      },
      {
        name: 'handler/restart',
        run: repeated(restarting),
        verify: (said) => includes(said, 'yak-web@'),
      },
    ], args)
  } finally {
    await served?.close()
    await box.close()
  }
}
if (import.meta.main) console.log(JSON.stringify(await measure(Deno.args)))
