// A batch through the connector's graph_query: its bundles live in two apps'
// stores, neither of which holds both, so the join is made at the door
// (@yaks/graph `answers`). A bundle may name its store with `.in=`.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { connector, fresh } from './probe.ts'
import { compiler } from '../../packages/esbuild/testing.ts'

let k = await fresh({}, (e) => {
  Object.assign(e, { ESBUILD: compiler() })
})
let owner = await k.account()
let agent = connector(k, owner.cookie)
let made = async (app: string, defs: unknown) => {
  await agent.answer('app_new', { slug: app, title: app, access: 'open' })
  for (
    let [path, content] of [
      ['index.html', `<h1>${app}</h1>`],
      ['vocab.json', JSON.stringify({ $defs: defs })],
    ]
  ) await agent.tool('app_files', { app, op: 'write', path, content })
  await agent.tool('app_deploy', { app })
}
await made('plants', { plant: { properties: { name: { type: 'string' } } } })
await made('waterings', {
  watering: {
    properties: {
      plant: { type: 'string', ref: 'entity', death: 'detach' },
      cups: { type: 'number' },
    },
  },
})
let [fern, moss, first, second] = [mint(), mint(), mint(), mint()]
await agent.tool('graph_apply', {
  app: 'plants',
  entities: [
    { entity: { eid: fern }, plant: { name: 'Fern' } },
    { entity: { eid: moss }, plant: { name: 'Moss' } },
  ],
})
await agent.tool('graph_apply', {
  app: 'waterings',
  entities: [
    { entity: { eid: first }, watering: { plant: fern, cups: 1 } },
    { entity: { eid: second }, watering: { plant: mint(), cups: 2 } },
  ],
})

let asked = async (args: Record<string, unknown>) =>
  JSON.stringify(await agent.tool('graph_query', args))
let holds = (said: string) =>
  Object.entries({ fern, moss, first, second })
    .flatMap(([name, eid]) =>
      said.includes(`"${eid}`) || said.includes(eid) ? [name] : []
    )

test('a batch joins the rows of two apps', async () => {
  let said = await asked({ q: '$p .plant; .watering.plant=$p' })
  equal(holds(said), ['fern', 'first'], said)
})

test('each bundle may name its own store', async () => {
  let said = await asked({
    q: '$p .plant .in=plants; .watering.plant=$p .in=waterings',
  })
  equal(holds(said), ['fern', 'first'], said)
})

test('a batch in one app is read there', async () => {
  let said = await asked({
    app: 'plants',
    q: '.plant .count; .plant.name=Moss',
  })
  equal(holds(said), ['moss'], said)
  equal(/count\\*":\s*2/.test(said), true, said)
})
