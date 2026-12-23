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

test('each invocation reads the toolkit of the kernel serving it now', async () => {
  let kit = { now: one('sha256:old') }
  let env = kernel(kit)
  let read = () => within({}, {}, () => current(env))
  equal(await read(), one('sha256:old'))
  kit.now = one('sha256:new')
  equal(await read(), one('sha256:new'))
})

test('a release holding a publication’s packages is not made again', async () => {
  let env = kernel({ now: one('sha256:new') })
  let read = (pinned: boolean) => {
    let basis = JSON.stringify([['@yaks/store@sha256:old'], null])
    let asset = { basis, pinned }
    let views = new Map([['app/release', { index: { [IMPORTS]: { asset } } }]])
    return within(
      {},
      {},
      () =>
        stale(
          { ...env, RELEASE_VIEWS: views } as unknown as
            & ToolkitEnv
            & ReleaseEnv,
          'app/release',
        ),
    )
  }
  equal(await read(false), true)
  equal(await read(true), false)
})
