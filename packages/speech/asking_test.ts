import { equal, test } from '@yaks/testing'
import type { Observation } from '@yaks/outside'
import { ELEVENLABS, speak, SpeechError, voices } from './mod.ts'

// ElevenLabs answering each request with the next of `answers`: a status, or
// null for a connection that drops.
let asked = (...answers: (number | null)[]) => {
  let sent = 0, seen: Observation[] = []
  let o = {
    provider: ELEVENLABS,
    key: 'k1',
    fetch: (() => {
      let status = answers[sent++]
      return status == null
        ? Promise.reject(new TypeError('reset'))
        : Promise.resolve(Response.json({ voices: [] }, { status }))
    }) as typeof fetch,
    observe: (e: Observation) => void seen.push(e),
  }
  return { o, sent: () => sent, kinds: () => seen.map((e) => e.kind) }
}

test('a voice listing that fails is asked for once more', async () => {
  for (let first of [null, 503, 429]) {
    let a = asked(first, 200)
    equal(await voices(a.o), [])
    equal([a.sent(), a.kinds()], [2, ['attempt-failed', 'answered']])
  }
})

test('speech, which is paid for, is asked for once however it fails', async () => {
  for (let status of [null, 503, 429]) {
    let a = asked(status, 200)
    let e = await speak({ ...a.o, text: 'Hi' }).catch((e) => e)
    equal(
      [e instanceof SpeechError, e.status, e.retry, e.counted, a.sent()],
      [true, status ?? 0, true, true, 1],
    )
  }
})

test('a refusal is an answer: asked once, and not counted', async () => {
  let a = asked(401, 200)
  let e = await voices(a.o).catch((e) => e)
  equal([e.status, e.retry, e.counted, a.sent(), a.kinds()], [
    401,
    false,
    false,
    1,
    ['answered'],
  ])
})
