import { equal, match, test, throws } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { runs } from './space-settings-tools.ts'

let reaching = () => {
  let did: unknown[] = []
  let space = { eid: 's1', slug: 'ada', slugs: [], title: 'Ada' }
  let reach = {
    host: {},
    own: () => Promise.resolve({ space, who: { person: 'p1', role: 'owner' } }),
    reported: () => {},
    dir: {
      space: (slug: string) =>
        Promise.resolve(slug == 'taken' ? { slug } : null),
      rename: (_: unknown, change: { slug?: string }) => {
        did.push(change.slug)
        return Promise.resolve({ ...space, slug: change.slug })
      },
      welcome: (_: unknown, share: { percent: number; calls: number }) => {
        did.push([share.percent, share.calls])
        return Promise.resolve({
          ...space,
          visitors: share.percent,
          visitorCalls: share.calls,
        })
      },
    },
  } as unknown as Parameters<typeof runs>[0]
  let tools = runs(reach)
  let set = async (args: object) => {
    let [said] = await tools.space_set(
      { entity: { eid: 'call' }, call: { args: { space: 'ada', ...args } } },
      undefined as unknown as Graph,
    ) as unknown as { content: { body: string } }[]
    return said.content.body
  }
  return { set, did }
}

test('a space moves to a free name and says the old one redirects', async () => {
  let { set, did } = reaching()
  match(
    await set({ slug: 'adacooks' }),
    /moved from ada\..*which redirects here.*until another space takes the name ada/,
  )
  await throws(() => set({ slug: 'taken' }), 'space taken is taken')
  await throws(() => set({ slug: 'support' }), 'is kept for yaks.app itself')
  equal(did, ['adacooks'])
})

test("an owner sets what a space's visitors may spend", async () => {
  let { set, did } = reaching()
  match(
    await set({ visitors: 40, visitor_calls: 10 }),
    /visitors may spend 40% of its model and voice budget.*one visitor 10 model calls/,
  )
  equal(did, [[40, 10]])
})
