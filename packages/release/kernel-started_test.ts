import { mint } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import type { Purgers } from '@yaks/workerd/purge'
import { equal, test } from '@yaks/testing'
import { kernelStarted, type Starting } from './kernel-started.ts'

test('a new kernel wakes recent apps and renews the apex pages', async () => {
  let asked: string[] = []
  let purged: string[][] = []
  let STORE = {
    child: (_kind: string, name: string) => ({
      fetch: (req: Request) => {
        asked.push(name + new URL(req.url).pathname)
        return Promise.resolve(new Response(null, { status: 204 }))
      },
    }),
  } as unknown as Children
  let PURGER = {
    idFromName: (name: string) => name,
    get: () => ({
      purge: (tags: string[]) => Promise.resolve(void purged.push(tags)),
    }),
  } as unknown as Purgers
  await kernelStarted(
    { STORE, PURGER } as Starting,
    () =>
      Promise.resolve([{
        entity: { eid: mint() },
        app: { store: 'ada/notes' },
      }]),
  )
  equal(asked, ['ada/notes/wake'])
  equal(purged, [['site']])
})
