// What a worker says once its store's door is gone (./worker.ts).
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
