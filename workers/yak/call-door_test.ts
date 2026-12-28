// A store's recorded calls run over its door, by a runner outside it.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { equal, test } from '@yaks/testing'
import { runner, toolEid } from '@yaks/tools'
import { callsOver } from '@yaks/tools/call-door'
import { parseTools } from '@yaks/tools/declared'
import { appStore } from './directory.ts'
import { graphOver } from '@yaks/store/store-graph'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { appVocab } from './vocab.ts'

let words = {
  $defs: {
    note: {
      tool: true,
      description: 'Keep a note',
      input: { title: { type: 'string' } },
      apply: [{ entity: { eid: '$note' }, doc: { title: '$title' } }],
    },
  },
}

test('a call runs over the door once, and never while its holder is at work', async () => {
  await using p = platform()
  let { space, app } = await seeded(p.env, 'private')
  let door = appStore(p.env.STORE, space, app, p.env)
  let sent = await door('/tools', {
    method: 'POST',
    body: JSON.stringify(parseTools(words, ['doc'])),
  }, ADA_OWNS)
  equal(sent.status, 200, await sent.text())
  let calls = callsOver((path, init) =>
    door.consume(
      path,
      async (r) => new Response(await r.text(), { status: r.status }),
      init,
      KERNEL,
    )
  )
  let told = await calls.tool(toolEid('note'))
  equal([told?.name, !!told?.command], ['note', true])
  equal(await calls.tool(crypto.randomUUID()), null)

  let over = graphOver(metaOf(door, KERNEL))
  let graph = {
    ...over,
    vocab: appVocab({}),
    apply: (rows: Bundle[], o?: { receipt?: unknown }) =>
      calls.land(rows, { say: !!o?.receipt }),
  } as unknown as Graph
  let owner = crypto.randomUUID()
  let run = runner(graph, {
    tools: [{ ...told!, run: (call: Bundle) => calls.run(call) }],
    owner,
    gone: async (holder) => !await calls.live(holder),
  })
  // Asked for later, so the store's own pool leaves it to this test.
  let asked = async (title: string, more: Record<string, unknown> = {}) => {
    let eid = crypto.randomUUID()
    let written = await door('/apply', {
      method: 'POST',
      body: JSON.stringify([{
        entity: { eid },
        call: { to: toolEid('note'), args: { title } },
        wake: { at: '2099-01-01T00:00:00Z' },
      }]),
    }, ADA_OWNS)
    equal(written.status, 200, await written.text())
    if (Object.keys(more).length) {
      await over.apply([{ entity: { eid }, ...more }])
    }
    return eid
  }
  let notes = async (title: string) =>
    (await over.read(`.doc.title="${title}"&*`)).filter((b) => !b.call)

  // A run a worker has: what makes a claim under its lease token stand.
  let leased = async (token: string, target: string) => {
    let eid = crypto.randomUUID()
    await over.apply([{
      entity: { eid },
      effect: {
        handler: 'call_ready',
        target,
        state: 'pending',
        attempts: 1,
        lease_owner: crypto.randomUUID(),
        lease_token: token,
        lease_expiry: new Date(Date.now() + 60_000).toISOString(),
      },
    }])
    return eid
  }

  let first = await asked('First')
  await leased(owner, first)
  await run.due(first)
  await run.due(first)
  let [kept, ...rest] = await notes('First')
  equal(rest, [])
  equal((kept.created as Comp).by, ADA_OWNS['x-yak-person'])
  let [result] = await over.read(`.result.call=${first}&*`)
  equal(
    String((result.content as Comp).body).includes(kept.entity.eid),
    true,
  )

  // An answer the runner writes is worded by the store, as it was written.
  let third = await asked('Third'), answer = crypto.randomUUID()
  let ended = crypto.randomUUID()
  await calls.land([
    { entity: { eid: answer }, doc: { title: 'Answered' } },
    {
      entity: { eid: ended },
      result: { call: third },
      content: { body: 'unworded' },
    },
  ], { say: true })
  let [worded] = await over.read(`.entity.eid=${ended}&*`)
  let body = String((worded.content as Comp).body)
  equal([body.includes('Answered'), body.includes('"created"')], [true, true])

  // Held by a run whose lease stands: left alone, until that lease is gone.
  let token = crypto.randomUUID()
  let held = await leased(token, first)
  equal(await calls.live(token), true)
  let second = await asked('Second', { execution: { by: token } })
  await run.due(second)
  equal(await notes('Second'), [])
  await over.apply([{ entity: { eid: held }, $delete: true }])
  equal(await calls.live(token), false)
  await run.due(second)
  equal((await notes('Second')).length, 1)

  // A rehearsal is answered as a write would be, and keeps nothing.
  let rehearsed = await calls.land([{
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'Rehearsed' },
  }], { check: true })
  equal(rehearsed.some((b) => (b.doc as Comp)?.title == 'Rehearsed'), true)
  equal(await notes('Rehearsed'), [])

  let ada = ADA_OWNS['x-yak-person']
  equal(await calls.caller({ by: ada }), { person: ada, level: 'owner' })
  let stranger = crypto.randomUUID()
  equal((await calls.caller({ by: stranger })).level, null)

  // Nobody but the kernel has these paths.
  let refused = await door('/calls/live', {
    method: 'POST',
    body: JSON.stringify({ holder: token }),
  }, ADA_OWNS)
  equal(refused.status, 404)
  await refused.body?.cancel()
})
