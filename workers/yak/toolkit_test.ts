import { equal, test } from '@yaks/testing'
import type { Toolkits } from '@yaks/esbuild/plan'
import { within } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import { current } from './toolkit.ts'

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
  }) as unknown as Env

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
