// The effects of an app's store that only a clock, a cut or a saved lookup sets
// off, each claimed by yak-steps and run by the kernel.
import type { Comp } from '@yaks/graph'
import { cleanup, equal, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { vale } from '../models-probe.ts'

test('yak-steps runs what a wake, a cut shell job and a saved lookup owe', async () => {
  let heard = new Set<string>()
  let v = await vale(() => ({ response: 'x' }), {
    deploy: false,
    steps: (effect) => void heard.add(effect),
  })
  cleanup(v.close)
  let words = await v.send('/vocab', {
    packages: ['@yaks/workflow'],
    $defs: {},
  })
  equal(words.status, 200, await words.text())
  let id = () => crypto.randomUUID()
  let at = new Date(Date.now() - 1000).toISOString()
  let call = id(), build = id(), cut = id(), handoff = id()
  let sent = await v.send('/apply', [
    { entity: { eid: id() }, doc: { title: 'Order' } },
    {
      entity: { eid: id() },
      step: {
        match: '$o .doc.title=Order',
        write: [{ entity: { eid: id() }, doc: { title: 'Fired' } }],
      },
      wake: { at },
    },
    {
      entity: { eid: call },
      call: { to: toolEid('mail_check'), args: {} },
      wake: { at },
    },
  ])
  equal(sent.status, 200, await sent.text())
  // What a deploy leaves of a build's shell job, and a lookup's handoff whose
  // attempt is gone, which has nobody to be delivered to.
  let left = await v.kernel('/apply', [
    { entity: { eid: build }, build: { key: 'k', call: cut } },
    {
      entity: { eid: cut },
      call: { to: toolEid('builder_shell'), source: build, args: { key: 'k' } },
      interrupted: { code: 'restart' },
    },
    {
      entity: { eid: handoff },
      work_review_handoff: { attempt: id(), prompt: 'Look at this' },
    },
  ])
  equal(left.status, 200, await left.text())
  await v.tick()
  let one = (q: string) =>
    until(async () => {
      await v.settled()
      return (await v.read(q))[0]
    }, { label: q, timeout: 8_000 })
  await one('.doc.title=Fired')
  await one(`.result.call=${call}`)
  // The cut job is asked again in a new call.
  let again = await until(async () => {
    await v.settled()
    return (await v.read(`.call.source=${build}&*`))
      .find((c) => c.entity.eid != cut)
  }, { label: 'the shell job asked again', timeout: 8_000 })
  equal((again!.call as Comp).to, toolEid('builder_shell'))
  await until(() => heard.has('work_review_send'), {
    label: 'the handoff',
    timeout: 8_000,
  })
  equal(
    ['step_fire', 'call_woken', 'builder_shell_cut', 'work_review_send']
      .filter((e) => !heard.has(e)),
    [],
  )
})
