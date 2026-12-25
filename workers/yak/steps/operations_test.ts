// An app's operations, claimed by yak-steps and run by the kernel: a request
// that may have gone out is never sent again.
import { effectEid } from '@yaks/effects/invocation'
import type { Comp } from '@yaks/graph'
import { cleanup, equal, test, until } from '@yaks/testing'
import { vale } from '../models-probe.ts'

test('a fetch under way as the kernel goes silent is not sent again', async () => {
  let started = Promise.withResolvers<void>()
  let answer = Promise.withResolvers<{ response: string }>()
  let fetches = 0
  let v = await vale(() => {
    started.resolve()
    return answer.promise
  }, {
    deploy: false,
    steps: (effect) => {
      if (effect != 'fetch') return
      fetches++
      return started.promise.then(() => {
        throw new Error('the kernel stopped answering')
      })
    },
  })
  cleanup(v.close)
  let call = crypto.randomUUID()
  let sent = await v.send('/apply', [{
    entity: { eid: call },
    call: {
      to: effectEid('fetch'),
      args: {
        url: 'https://ada.yaks.app/vale/api/ai/run',
        method: 'POST',
        body: { model: 'typesafe/jev', input: { prompt: 'once' } },
      },
    },
  }])
  equal(sent.status, 200, await sent.text())
  let run = await until(async () => {
    let [row] = await v.read('.effect.handler=fetch&*')
    let effect = row?.effect as Comp | undefined
    return effect?.state == 'failed' ? effect : undefined
  }, { label: 'the run given up', timeout: 10_000 })
  equal(!!run.error, true)
  answer.resolve({ response: 'late' })
  await v.settled()
  equal([fetches, v.asked.length], [1, 1])
})
