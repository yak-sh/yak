// A store judges a relayed turn's commands and writes: who may, and as whom.
import type { Bundle, Comp } from '@yaks/graph'
import type { Caller } from '@yaks/connector/app-command'
import { turnsOver } from '@yaks/session/turn-door'
import type { Dispatch } from '@yaks/store/door'
import { token } from '@yaks/graph/sha256'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { equal, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { parseTools } from '@yaks/tools/declared'
import { appStore } from './directory.ts'
import { graphOver } from '@yaks/store/store-graph'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS } from '../../packages/identity/testing.ts'

let EVE = 'e0000000-0000-4000-8000-0000000000ee'
let words = {
  $defs: {
    note: {
      tool: true,
      description: 'Keep a note',
      input: { title: { type: 'string' } },
      apply: [{ entity: { eid: '$note' }, doc: { title: '$title' } }],
    },
    ring: { tool: true, description: 'Ring the bell', worker: '/ring' },
  },
}

let refused = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return (error as Error).name
  }
  return 'nothing'
}

test('a relayed turn commands and writes only as its person may', async () => {
  await using p = platform()
  let { env } = p
  let { space, app } = await seeded(env, 'private')
  let rung = 0
  env.DISPATCH = {
    get: () => ({
      fetch: () => (rung++, Promise.resolve(Response.json({}))),
    }),
  } as Dispatch
  let store = appStore(env.STORE, space, app, env)
  let tools = parseTools(words, ['doc'])
  let declared = await store('/tools', {
    method: 'POST',
    body: JSON.stringify(tools),
  }, ADA_OWNS)
  equal(declared.status, 200, await declared.text())
  let over = (headers: Record<string, string>) =>
    turnsOver<Caller>((path, init) =>
      store.consume(
        path,
        async (r) => new Response(await r.text(), { status: r.status }),
        init,
        headers,
      )
    )
  let turns = over(KERNEL)
  let call = (name: string, by: string, args = {}): [Bundle, Bundle] => [
    { entity: { eid: crypto.randomUUID() }, call: { to: toolEid(name), args } },
    { entity: { eid: crypto.randomUUID() }, created: { by }, $actor: { by } },
  ]
  let run = (name: string, by: string, args = {}) =>
    turns.command(name, tools[name], ...call(name, by, args))

  // The app's worker is the kernel's to call: the store only says for whom.
  let judged = await run('ring', ADA)
  equal('caller' in judged && [judged.caller.person, judged.caller.role], [
    ADA,
    'owner',
  ])
  equal(rung, 0)
  equal('answer' in await run('note', ADA, { title: 'Hers' }), true)
  equal(await refused(run('ring', EVE)), 'Denied')
  equal(await refused(run('note', EVE, { title: 'Not hers' })), 'Denied')

  let row = (title: string) => [
    { entity: { eid: crypto.randomUUID() }, doc: { title } },
  ]
  await turns.as(ADA, row('As Ada'))
  equal(await refused(turns.as(EVE, row('As Eve'))), 'Denied')
  let g = graphOver(metaOf(store, KERNEL))
  let kept = (await g.read('.doc&?created&.order=doc.title')).map((b) => [
    (b.doc as Comp).title,
    (b.created as Comp).by,
  ])
  equal(kept, [['As Ada', ADA], ['Hers', ADA]])

  // A turn's own rows keep the signer they name, and a lost race says so.
  let line = crypto.randomUUID()
  await turns.apply([{
    entity: { eid: line },
    doc: { title: 'Signed' },
    $actor: { by: app.eid },
  }])
  let [signed] = await g.get([line])
  equal((signed.created as Comp).by, app.eid)
  equal(
    await refused(turns.apply([{
      entity: { eid: line },
      doc: { title: 'Late' },
      $was: { doc: { title: token('Something else') } },
    }])),
    'Stale',
  )

  // Only the kernel has these paths.
  equal(await refused(over(ADA_OWNS).as(ADA, row('A page'))) != 'nothing', true)
})
