// A worker at its store's door (./worker.ts): what it says once the door is
// gone, and how it leaves.
import { denoListen } from '@yaks/api'
import * as disk from '@yaks/file/io'
import { resolvers } from '@yaks/fp'
import { equal, test, throws } from '@yaks/testing'
import { attached } from './worker.ts'

test('a worker whose door is gone ends, and reports nothing more from any part', async () => {
  let stop = new AbortController()
  let said: string[] = []
  let { store, told } = attached(
    `/tmp/yak-no-door-${crypto.randomUUID()}/store.sock`,
    stop,
    (error) => void said.push((error as Error).message),
  )
  void told(new Error('before'))
  let error = await throws(() => store.fetch('http://store/query'), /is gone/)
  void told(error, { tags: { phase: 'lease' } })
  void told(new Error('a claim it could not give back'))
  await store.close()
  equal([said, stop.signal.aborted], [['before'], true])
  equal((error as Error & { dormant?: boolean }).dormant, true)
})

test('a worker leaves without waiting for a store call it gave up on', async () => {
  let dir = await disk.makeTempDir({ prefix: 'yak-worker-test-' })
  let path = `${dir}/store.sock`
  let asked = resolvers<void>(), dropped = resolvers<Response>()
  let server = denoListen({ path, onListen: () => {} }, (request) => {
    request.signal.addEventListener(
      'abort',
      () => dropped.resolve(new Response()),
    )
    asked.resolve()
    return dropped.promise
  })
  try {
    let { store } = attached(path, new AbortController(), () => undefined)
    let call = throws(() => store.fetch('http://store/host/tools'))
    await asked.promise
    await store.close()
    await call
    // The store hears it too, so a tool that heeds its signal stops.
    await dropped.promise
  } finally {
    dropped.resolve(new Response())
    await server.shutdown()
    await disk.remove(dir, { recursive: true })
  }
})
