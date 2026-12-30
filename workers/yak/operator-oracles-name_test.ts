import { equal, test } from '@yaks/testing'
import { line } from '@yaks/query'
import { named } from '@yaks/topic'
import { short } from '@yaks/id'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { declared } from './testing.ts'
import { operatorContext } from './operator-lent.ts'
import {
  oracleMap,
  oracleOf,
  oracleTopic,
} from '@yaks/operator/operator-oracles'
import { oracles } from './operator-lent.ts'
import { operatorStore } from './operator-store.ts'
import { durable } from '../../packages/durable-object/testing.ts'

let person = crypto.randomUUID()
let { env } = platform('operator-oracle-names')
let dir = directoryOf(env.STORE)
let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
let eid = await dir.mint(person, 'home', 'Home', owner)
let space = (await dir.at(eid))!
let app = async () => {
  let eid = crypto.randomUUID()
  await dir.apply({
    entities: [{
      entity: { eid },
      app: { space: space.eid, slug: 'recipes', version: 1, access: 'private' },
      doc: { title: 'Recipe box' },
    }],
  }, owner)
  await declared(env, space, (await dir.app(space, 'recipes'))!, {
    vocab: { $defs: {} },
    tools: {},
  })
  return eid
}
let old = await app()
let { g } = await operatorStore(durable())
let oldTopic = oracleOf(person, old)
// A projection kept by the code before names were scoped to their subject.
await g.apply([{
  entity: { eid: oldTopic },
  topic: { name: named(`home/recipes ${person}`) },
  operator_oracle: { person, subject: old },
  content: { body: 'What the old recipe box learned.' },
}], { trusted: true })
await dir.apply({ entities: [{ entity: { eid: old }, $delete: true }] }, owner)
let current = await app()
let ctx = await operatorContext(env, { person }, space)

test('a reused app slug gets its own oracle without taking the old topic or its learned contents', async () => {
  await oracleMap(oracles, ctx, g, space)
  equal(await oracleTopic(oracles, ctx, g, current), oracleOf(person, current))
  let [kept] = await g.get([oldTopic])
  equal(kept.content, { body: 'What the old recipe box learned.' })
  let [fresh] = await g.get([oracleOf(person, current)])
  equal(fresh.content, undefined)
  equal(fresh.doc, {
    title: 'home/recipes',
    body: 'Recipe box. https://home.yaks.app/recipes/',
  })
  let before = await g.read(line`.topic&*`)
  await oracleMap(oracles, ctx, g, space)
  equal(await g.read(line`.topic&*`), before)
})

test('the map describes the current space and another space resolves by slug', async () => {
  let away = await dir.mint(person, 'away', 'Away', owner)
  await dir.apply({
    entities: [{
      entity: { eid: crypto.randomUUID() },
      operator_reach: { operator: space.eid, space: away, role: 'editor' },
    }],
  }, owner)
  let their = await operatorContext(env, { person }, space)
  let map = await oracleMap(oracles, their, g, space)
  equal(map.includes('app home/recipes'), true)
  equal(map.includes('space away'), false)
  equal(await oracleTopic(oracles, their, g, 'away'), oracleOf(person, away))
})

test('the map gives a topic whose handle another entity shares an id that names it alone', async () => {
  let topic = oracleOf(person, current)
  // The same first ten digits, and another last one.
  let twin = topic.slice(0, -1) + (topic.endsWith('0') ? '1' : '0')
  await g.apply([{ entity: { eid: twin }, doc: { title: 'Twin' } }], {
    trusted: true,
  })
  let map = await oracleMap(oracles, ctx, g, space)
  let [, said] = map.match(/- (#\S+) app home\/recipes/)!
  equal(said, `#${topic}`)
  equal(await g.address([said]), new Map([[said, topic]]))
  equal(await oracleTopic(oracles, ctx, g, said), topic)
  // A tool that takes a topic reads the short one as the topic too.
  equal(
    await g.address([short(topic)], 'topic'),
    new Map([[short(topic), topic]]),
  )
  equal(
    map.includes(`- ${short(oracleOf(person, space.eid))} space home`),
    true,
  )
})
