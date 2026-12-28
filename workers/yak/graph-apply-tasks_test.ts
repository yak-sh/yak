// A task is in its space's own store, which no app holds: graph_apply finds
// it by its id through the whole kernel, as task_update would write it.
import { equal, ok, test, throws } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { mint } from '@yaks/graph'
import type { Env } from './env.ts'
import { connector, fresh, owned, unique } from './probe.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'

let operatorService = await hostedOperatorService()

let operatorMemory = await hostedOperatorMemory()

let env: Env
let k = await fresh({}, (e) => env = e)
let person = await k.account()
let agent = connector(k, person.cookie)
let slugs = [unique('one'), unique('two')]
let spaces: string[] = []
for (let slug of slugs) spaces.push(await owned(k, person.person, slug))
let stores = spaces.map(() => operatorMemory())
let before = env!.BUILDER
let services = new Map(spaces.map((space, i) => [
  space,
  operatorService(
    env!,
    { person: person.person, space, role: 'owner' },
    operatorModel((req) =>
      Promise.resolve({ id: mint(), model: req.model, items: [] })
    ),
    stores[i],
  ),
]))
env!.BUILDER = {
  ...before,
  idFromName: (name: string) => name,
  get: (id: unknown) =>
    services.get(String(id))?.binding.get(String(id) as never) ??
      before.get(before.idFromName(String(id))),
} as unknown as Env['BUILDER']
for (let slug of ['notes', 'extra']) {
  await agent.tool('app_new', {
    blank: true,
    space: slugs[0],
    slug,
    title: slug,
  })
}

// A task in each store: T-1 in both, and T-2 in the first alone.
let task = async (i: number, title: string) => {
  let eid = mint()
  await stores[i].g.apply([{ entity: { eid }, task: {}, doc: { title } }], {
    trusted: true,
  })
  return eid
}
let one = await task(0, 'Water the ferns')
let two = await task(1, 'Sweep the hall')
let three = await task(0, 'Fold the chairs')
let row = async (i: number, eid: string) => (await stores[i].g.get([eid]))[0]
let apply = (args: Record<string, unknown>) => agent.tool('graph_apply', args)

test('graph_apply cancels a task by id with no app named, and check keeps nothing', async () => {
  let bundles = [{ entity: { eid: one }, cancelled: { reason: 'Rain' } }]
  await apply({ bundles, check: true })
  equal((await row(0, one)).cancelled, undefined)
  await apply({ bundles })
  equal(((await row(0, one)).cancelled as Comp).reason, 'Rain')
  equal((await row(1, two)).cancelled, undefined)
  // No app took a second row under its id.
  let found = JSON.parse(
    await agent.tool('graph_query', { q: `.entity.eid=${one}` }),
  ) as Bundle[]
  equal(found, [])
})

test('graph_apply takes a task number, and asks which space only where two hold it', async () => {
  await apply({ edits: [{ id: 'T-2', set: { 'doc.title': 'Stack them' } }] })
  equal(((await row(0, three)).doc as Comp).title, 'Stack them')
  let bundles = [{ entity: { eid: 'T-1' }, completed: {} }]
  let refused = await apply({ bundles }).then(() => '', (e) => String(e))
  for (let slug of slugs) ok(refused.includes(slug), refused)
  ok(!refused.includes('candidate apps'), refused)
  await apply({ bundles, space: slugs[1] })
  ok((await row(1, two)).completed)
  equal((await row(0, one)).completed, undefined)
})

test('graph_apply writes on a task only what the task tools change, and another person finds none', async () => {
  let written = { entity: { eid: three }, content: { body: 'x' } }
  await throws(
    () => apply({ bundles: [written] }),
    "can't be written on a task",
  )
  let other = await k.account()
  let theirs = connector(k, other.cookie)
  await throws(() =>
    theirs.tool('graph_apply', {
      bundles: [{ entity: { eid: three }, cancelled: {} }],
    })
  )
  equal((await row(0, three)).cancelled, undefined)
})

test('graph_apply edits the text a task holds, by id or number, with no app named', async () => {
  let eid = await task(0, 'Pack')
  await stores[0].g.apply([{ entity: { eid }, doc: { body: 'Socks.' } }], {
    trusted: true,
  })
  let edit = (id: string, text: object, more = {}) =>
    apply({ edits: [{ id, text: [{ path: 'doc.body', ...text }] }], ...more })
  let body = async () => ((await row(0, eid)).doc as Comp).body
  await edit(eid, { append: ' Boots.' })
  equal(await body(), 'Socks. Boots.')
  let { num } = (await row(0, eid)).entity
  await edit(`T-${num}`, { find: 'Socks', replace: 'Hats' })
  equal(await body(), 'Hats. Boots.')
  await edit(eid, { append: ' Map.' }, { space: slugs[0] })
  equal(await body(), 'Hats. Boots. Map.')
})
