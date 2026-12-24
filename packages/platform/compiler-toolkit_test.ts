import { equal, test } from '@yaks/testing'
import type { Toolkits } from '@yaks/esbuild/plan'
import { within } from '@yaks/workerd/defects'
import { IMPORTS } from './fingerprint.ts'
import type { ReleaseEnv } from './bucket.ts'
import { current, stale, type ToolkitEnv } from './compiler-toolkit.ts'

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
  }) as unknown as ToolkitEnv & ReleaseEnv

let one = (version: string): Toolkits => ({
  '@yaks/store': { version, uses: [] },
})

// Whether a release of this basis is stale beside the toolkit serving now.
let outdated = (basis: unknown[], pinned = false, linking?: unknown) => {
  let env = kernel({ now: one('sha256:new') })
  let asset = { basis: JSON.stringify(basis), pinned, linking }
  let views = new Map([['app/release', { index: { [IMPORTS]: { asset } } }]])
  return within(
    {},
    {},
    () =>
      stale(
        { ...env, RELEASE_VIEWS: views } as unknown as ToolkitEnv & ReleaseEnv,
        'app/release',
      ),
  )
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
