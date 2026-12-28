// An app's store, yak-steps and the kernel's `Steps`, each reached only as its
// binding reaches it: a chain of builders, and a step after a commit.
import type { Bundle, Comp } from '@yaks/graph'
import type { Dispatch } from '@yaks/store/door'
import { equal, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { parseTools } from '@yaks/tools/declared'
import { appStore } from '../directory.ts'
import { seeded, signedPlatform as platform } from '../testing.ts'
import { ADA, ADA_OWNS } from '../../../packages/identity/testing.ts'
import { bindSteps } from './testing.ts'

let words = {
  $defs: {
    shout: {
      tool: true,
      title: 'Shout it',
      worker: '/shout',
      input: { binding: { type: 'object' }, template: { type: 'string' } },
    },
  },
}

test("yak-steps runs an app's builders and its steps, signed as their writer", async () => {
  await using p = platform()
  let { env } = p
  let heard = new Set<string>()
  bindSteps(env, (effect) => void heard.add(effect))
  let { space, app } = await seeded(env, 'private')
  env.DISPATCH = {
    get: () => ({
      fetch: async (req: Request) => {
        let { binding, template: slot } = await req.json() as {
          binding: { entities: string[]; vars: { body: string } }
          template: string
        }
        return Response.json({
          outputs: [{
            slot,
            inputs: [binding.entities[0]],
            components: { doc: { body: `${binding.vars.body} ${slot}` } },
          }],
        })
      },
    }),
  } as Dispatch
  let store = appStore(env.STORE, space, app)
  let send = async (path: string, body: unknown) => {
    let res = await store(path, {
      method: 'POST',
      body: JSON.stringify(body),
    }, ADA_OWNS)
    equal(res.status, 200, await res.text())
  }
  let rows = async (q: string): Promise<Bundle[]> =>
    (await store(`/query?q=${encodeURIComponent(q)}`, {}, ADA_OWNS)).json()
  await send('/tools', parseTools(words, ['doc']))
  let builder = (slot: string, query: string) => ({
    entity: { eid: crypto.randomUUID() },
    doc: { title: slot },
    content: { body: slot },
    builder: { query, to: toolEid('shout'), immediate: true },
  })
  let made = crypto.randomUUID()
  await send('/apply', [
    builder('one', '$t .doc.title=Source, doc.body=$body'),
    builder('two', '$o .built.slot=one, built.current=true, doc.body=$body'),
    {
      entity: { eid: crypto.randomUUID() },
      step: {
        match: '$o .doc.title=Order',
        write: [{ entity: { eid: made }, doc: { title: 'Receipt' } }],
        when: 'commit',
      },
    },
  ])
  await send('/apply', [
    {
      entity: { eid: crypto.randomUUID() },
      doc: { title: 'Source', body: 'go' },
    },
    { entity: { eid: crypto.randomUUID() }, doc: { title: 'Order' } },
  ])
  let one = <T>(q: string, label: string) =>
    until(async () => (await rows(q))[0], {
      label,
      timeout: 10_000,
    }) as Promise<
      T
    >
  let two = await one<Bundle>(
    '.built.slot=two, built.current=true&*',
    'the second builder',
  )
  equal((two.doc as Comp).body, 'go one two')
  let receipt = await one<Bundle>('.doc.title=Receipt&*', 'the step')
  equal((receipt.created as Comp).by, ADA)
  equal(
    ['builder_answer', 'builder_open', 'step_run'].filter((e) => !heard.has(e)),
    [],
  )
})
