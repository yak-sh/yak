import { memoryBucket } from '../blob/testing.ts'
import { equal, ok, test, throws } from '@yaks/testing'
import { handoff } from './rewind.ts'

let pages = async function* () {
  yield { rows: ['first'], count: 1 }
  yield { rows: ['second'], count: 1 }
}

test('a restarted rewind can reopen the capture after a replay failed', async () => {
  let { bucket, held } = memoryBucket()
  let current = handoff(bucket, 'shop')
  let capture = await current.save('restore', pages())
  let seen: string[] = []
  await throws(() =>
    current.replay<string>(capture, (rows) => {
      if (seen.length) throw new Error('interrupted')
      seen.push(...rows)
      return Promise.resolve()
    }), /interrupted/)
  equal(seen, ['first'])

  let restarted = handoff(bucket, 'shop')
  let reopened = ok(await restarted.read())
  equal(reopened.count, 2)
  await restarted.replay<string>(reopened, (rows) => {
    seen.push(...rows)
    return Promise.resolve()
  })
  equal(seen, ['first', 'first', 'second'])
  await restarted.clear(reopened)
  equal(held.size, 0)
})

test('a restart during capture can clear every staged page', async () => {
  let { bucket, held } = memoryBucket()
  let interrupted = async function* () {
    yield { rows: ['first'], count: 1 }
    throw new Error('interrupted')
  }
  await throws(
    () => handoff(bucket, 'shop').save('restore', interrupted()),
    /interrupted/,
  )

  let restarted = handoff(bucket, 'shop')
  let capture = ok(await restarted.read())
  equal(capture.count, undefined)
  await restarted.clear(capture)
  equal(held.size, 0)
})
