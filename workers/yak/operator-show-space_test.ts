// graph_show with a space reads the ids no app holds in that space's Operator
// store, for a caller with its seat, by T-number and by eid. A caller outside
// the space, without its seat, gets today's answer and is not shown them.
import { test } from '@yaks/testing'
import { assert, assertStringIncludes } from '@std/assert'
import { type Bundle, mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import { whole } from '@yaks/query/core'
import { attachmentCore } from '@yaks/operator/operator-graph-tools'
import { operatorVocab } from './operator-store.ts'
import { operatorMemory } from './operator-testing.ts'

test('graph_show with a space reads the Operator store, by T-number and eid; a non-member is not shown', async () => {
  let store = operatorMemory()
  let apps = operatorMemory()
  let token = `Opshow${crypto.randomUUID().replaceAll('-', '')}`
  let task = mint()
  await store.g.apply(
    [{ entity: { eid: task }, task: {}, doc: { title: token } }],
    { trusted: true },
  )
  let [row] = await store.g.read(whole(`.entity.eid=${task}`)) as Bundle[]
  assert(row?.entity.num != null, 'the store numbers its task')
  let show = async (member: boolean, ids: string[]) => {
    let host = {
      operating: false,
      own: (_named: Record<string, unknown>) => {
        if (!member) {
          return Promise.reject(refuse('access', 'not a member of this space'))
        }
        return Promise.resolve({
          space: { eid: 'space' } as never,
          who: { person: 'owner' },
          query: async (q: string) => await store.g.read(whole(q)),
          apply: () => Promise.resolve([]),
        })
      },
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
    let run = await tool.run(
      {
        entity: { eid: mint() },
        call: { to: toolEid('graph_show'), args: { ids, space: 'show' } },
      } as Bundle,
      apps.g as never,
    )
    return JSON.stringify(run)
  }
  assertStringIncludes(await show(true, [`T-${row.entity.num}`]), token)
  assertStringIncludes(await show(true, [task]), token)
  let outsider = await show(false, [task])
  assert(!outsider.includes(token), 'a non-member is not shown the task')
  assertStringIncludes(
    outsider,
    'name nothing',
    "a non-member gets today's answer",
  )
})
