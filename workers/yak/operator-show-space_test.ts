// graph_show with a space reads the ids no app holds in that space's Operator
// store, for a caller with its seat, by T-number and by eid. A caller outside
// the space, without its seat, is not shown them: the kernel test below goes
// through the real seat check (agent.ts `own`, via inSpace), not a fake.
import { test } from '@yaks/testing'
import { assert, assertStringIncludes } from '@std/assert'
import { type Bundle, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { whole } from '@yaks/query/core'
import { toolEid } from '@yaks/tools'
import { attachmentCore } from '@yaks/operator/operator-graph-tools'
import { operatorVocab } from './operator-store.ts'
import { operatorMemory } from '@yaks/operator/testing'
import { GRAPH } from '@yaks/operator/operator-graph'
import { connector, kernel, seed, signIn } from './probe.ts'

test('graph_show with a space reads the Operator store, by T-number and eid', async () => {
  let store = operatorMemory()
  let apps = operatorMemory()
  let token = `Opshow${crypto.randomUUID().replaceAll('-', '')}`
  let task = mint()
  let beside = `Beside${mint()}`
  await store.g.apply(
    [
      { entity: { eid: task }, task: {}, doc: { title: token } },
      {
        entity: { eid: mint() },
        comment: { target: task },
        doc: { body: beside },
      },
    ],
    { trusted: true },
  )
  let [row] = await store.g.read(whole(`.entity.eid=${task}`)) as Bundle[]
  assert(row?.entity.num != null, 'the store numbers its task')
  let host = {
    operating: false,
    own: (_named: Record<string, unknown>) =>
      Promise.resolve({
        space: { eid: 'space' } as never,
        who: { person: 'owner' },
        query: async (q: string) => await store.g.read(whole(q)),
        apply: () => Promise.resolve([]),
      }),
    vocab: () => Promise.resolve(operatorVocab),
  }
  let tool = attachmentCore(
    host,
    { vocab: operatorVocab },
    () => Promise.resolve({ eid: 'space' }),
    () => Promise.resolve(operatorVocab),
    () => Promise.resolve(operatorVocab),
    (g) => Promise.resolve(g),
  ).find((t) => t.name == 'graph_show')!
  let show = async (ids: string[]) =>
    JSON.stringify(
      await tool.run(
        {
          entity: { eid: mint() },
          call: { to: toolEid('graph_show'), args: { ids, space: 'show' } },
        } as Bundle,
        apps.g as never,
      ),
    )
  let byNumber = await show([`T-${row.entity.num}`])
  assertStringIncludes(byNumber, token)
  // The comment has that number too, in its own series.
  assert(!byNumber.includes(beside), 'T-1 is not shown C-1')
  assertStringIncludes(await show([task]), token)
})

test('a non-member is not shown the Operator store task, through the real seat check', async () => {
  let k = await kernel()
  try {
    let slug = `show${crypto.randomUUID().slice(0, 6)}`
    let them = await seed(k, [{ slug, apps: ['a'] }])
    let at = (await k.dir.space(slug))!
    let token = `Opshow${crypto.randomUUID().replaceAll('-', '')}`
    let task = mint()
    let graph = async (asked: unknown) => {
      let r = await k.env.BUILDER!.get(k.env.BUILDER!.idFromName(at.eid)).fetch(
        new Request(`https://builder${GRAPH}`, {
          method: 'POST',
          headers: { 'x-yak-kernel': '1', 'x-space-eid': at.eid },
          body: JSON.stringify(asked),
        }),
      )
      return (await r.json()) as Bundle[]
    }
    await graph({
      by: them.person,
      bundles: [{ entity: { eid: task }, task: {}, doc: { title: token } }],
    })
    await k.settled()
    let [row] = await graph({ q: line`.entity.eid=${task}&*` })
    let show = async (cookie: string, ids: string[]) =>
      JSON.stringify(
        await connector(k, cookie).call('tools/call', {
          name: 'graph_show',
          arguments: { ids, space: slug },
        }),
      )
    // The owner's read is the positive control: without it, the negative
    // below could pass for the wrong reason.
    assertStringIncludes(
      await show(them.cookie, [`T-${row.entity.num}`]),
      token,
    )
    assertStringIncludes(await show(them.cookie, [task]), token)
    let stranger = await signIn(k)
    let outsider = await show(stranger.cookie, [task])
    assert(!outsider.includes(token), 'a non-member is not shown the task')
    let byNumber = await show(stranger.cookie, [`T-${row.entity.num}`])
    assert(
      !byNumber.includes(token),
      'a non-member is not shown it by T-number',
    )
  } finally {
    await k.stop()
  }
})
