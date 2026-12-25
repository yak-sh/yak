import { clock, equal, test } from '@yaks/testing'
import type { Observation } from '@yaks/outside'
import { faultCode, fetched, type Images, transformImage } from './transform.ts'

let picture = () => new Blob(['picture']).stream()
let busy = () =>
  Object.assign(new Error('IMAGES_ERROR 9522: busy'), { code: 9522 })
let unread = () =>
  Object.assign(new Error('IMAGES_ERROR 9520: format'), { code: 9520 })

// A codec that fails with each of `failures` in turn, then answers what it read.
let codec = (...failures: Error[]) => {
  let read: string[] = []
  let images: Images = {
    input: (stream) => ({
      transform: () => ({
        output: async () => {
          read.push(await new Response(stream).text())
          let failure = failures.shift()
          if (failure) throw failure
          return { response: () => new Response('small') }
        },
      }),
    }),
  }
  return { images, read }
}
let outside = () => {
  let events: string[] = []
  return {
    events,
    clock: { ...clock(), pause: () => Promise.resolve() },
    observe: (e: Observation) => void events.push(e.kind),
  }
}

test('a picture that can be opened again is sent again once', async () => {
  let { images, read } = codec(busy()), out = outside()
  let small = await transformImage(
    picture,
    80,
    images,
    undefined,
    undefined,
    out,
  )
  equal(await small.text(), 'small')
  equal(read, ['picture', 'picture'])
  equal(out.events, ['attempt-failed', 'answered'])

  let down = codec(busy(), busy(), busy())
  let failed = await transformImage(
    picture,
    80,
    down.images,
    undefined,
    undefined,
    out,
  )
    .catch((e) => e)
  equal(down.read.length, 2)
  equal([failed.message, failed.counted, faultCode(failed)], [
    'IMAGES_ERROR 9522: busy',
    true,
    9522,
  ])
})

test('a stream already read, and a picture the codec refuses, are sent once', async () => {
  let once = codec(busy(), busy())
  let lost = await transformImage(
    picture(),
    80,
    once.images,
    undefined,
    undefined,
    outside(),
  )
    .catch((e) => e)
  equal([once.read.length, faultCode(lost)], [1, 9522])

  let refusal = unread(), refused = codec(refusal)
  let thrown = await transformImage(
    picture,
    80,
    refused.images,
    undefined,
    undefined,
    outside(),
  )
    .catch((e) => e)
  equal([refused.read.length, thrown === refusal], [1, true])
})

test('an address answers its last failure where nothing observes it', async () => {
  let sent = 0
  let answer = await fetched(
    {
      service: 'test',
      name: 'picture',
      replay: { kind: 'read' },
      attempts: 2,
    },
    () => Promise.resolve(new Response('down', { status: 503 + sent++ })),
  )
  equal([sent, answer.status, await answer.text()], [2, 504, 'down'])
})
