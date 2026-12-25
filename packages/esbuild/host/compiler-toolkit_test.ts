import { equal, test } from '@yaks/testing'
import type { Toolkits } from '@yaks/esbuild/plan'
import { within } from '@yaks/workerd/defects'
import { IMPORTS, type Released } from './built.ts'
import { asset, current, stale, type ToolkitEnv } from './compiler-toolkit.ts'
import { system } from '@yaks/fp'

// A Store host's ASSETS: one binding for its isolate's life, answering for
// whichever kernel serves now.
let kernel = (kit: { now: Toolkits }) =>
  ({
    ASSETS: {
      fetch: (req: Request) =>
        Promise.resolve(
          new URL(req.url).pathname == '/_compiler/toolkit.json'
            ? Response.json(kit.now)
            : new Response(null, { status: 404 }),
        ),
    },
  }) as unknown as ToolkitEnv

let one = (version: string): Toolkits => ({
  '@yaks/store': { version, uses: [] },
})

// Whether a release of this basis is stale beside the toolkit serving now.
let outdated = (basis: unknown[], pinned = false, linking?: unknown) => {
  let env = kernel({ now: one('sha256:new') })
  let asset = { basis: JSON.stringify(basis), pinned, linking }
  let release = {
    index: () => Promise.resolve({ [IMPORTS]: { asset } }),
    read: () => Promise.resolve(null),
  }
  return within({}, {}, () => stale(env, release as unknown as Released))
}

test('each invocation reads the toolkit of the kernel serving it now', async () => {
  let kit = { now: one('sha256:old') }
  let env = kernel(kit)
  let read = () => within({}, {}, () => current(env))
  equal(await read(), one('sha256:old'))
  kit.now = one('sha256:new')
  equal(await read(), one('sha256:new'))
})

test('a release holding a publication’s packages is not made again', async () => {
  let read = (pinned: boolean) =>
    outdated([['@yaks/store@sha256:old'], null], pinned)
  equal(await read(false), true)
  equal(await read(true), false)
})

test('a release holding two versions of React is made again, once', async () => {
  let split = ['@yaks/store@sha256:new', 'react@19.3.0', 'react-dom@19.3.1']
  equal(await outdated([split, null]), true)
  equal(await outdated([split, null, 'apart']), false)
  equal(await outdated([split, null], true), false)
  equal(
    await outdated([[...split.slice(0, 2), 'react-dom@19.3.0'], null]),
    false,
  )
})

test('a release starting a worker at its bare address is made again, once', async () => {
  let basis = [['@yaks/store@sha256:new'], null]
  let workers = { 'grow.ts': 'a' }
  equal(await outdated(basis, false, { workers }), true)
  equal(await outdated(basis, false, { workers, starters: {} }), false)
  equal(await outdated(basis, false, { workers: {} }), false)
  equal(await outdated(basis, true, { workers }), false)
})

test('a compiler asset outlasts a hiccup; a lasting 5xx is Unsent, a missing one null', async () => {
  let read = async (...statuses: number[]) => {
    let asked = 0
    let got = await asset({
      ASSETS: {
        fetch: () =>
          Promise.resolve(
            Response.json({ v: 1 }, { status: statuses[asked++] }),
          ),
      },
      CLOCK: { ...system, pause: () => Promise.resolve() },
    } as unknown as ToolkitEnv, '/x').catch((e) => e.name)
    return [asked, got]
  }
  equal(await read(503, 200), [2, { v: 1 }])
  equal(await read(503, 503, 503), [3, 'Unsent'])
  equal(await read(404), [1, null])
})
