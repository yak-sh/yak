import { askOperator } from '@yaks/operator/testing-conversations'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import type { Comp } from '@yaks/graph'
import { parseTools } from '@yaks/tools/declared'
import type { Item, Request } from '@yaks/model'
import { ORACLE } from '@yaks/topic'
import { short } from '@yaks/id'
import { preparedPlatform as platform, state } from './testing.ts'
import { declared } from './testing.ts'
import { directoryOf, stamp } from './directory.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel, promptOf } from '@yaks/operator/operator-in-memory'
import { operating, operatorContext } from './operator-lent.ts'
import { drain } from '@yaks/operator/operator-drain'
import {
  oracleContext,
  oracleMap,
  oracleOf,
  oracleTopic,
} from '@yaks/operator/operator-oracles'
import { oracles } from './operator-lent.ts'
import { NOTES } from '@yaks/serving/files'
import { staged } from '@yaks/release/release-files'
import { r2RawObjects } from '@yaks/platform/bucket'
import { conversationOf } from '@yaks/operator/operator-host'
import { rootOf } from '@yaks/operator/operator-root'
import { instructionsOf } from '@yaks/session/told'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { owned } from '@yaks/operator/operator-access'
import { operatorApi } from '@yaks/operator/operator-api'
import { link } from '@yaks/edge'

let operatorMemory = await hostedOperatorMemory()

let owner = crypto.randomUUID()
let { env } = platform('operator-oracles')
let dir = directoryOf(env.STORE)
let id = await dir.mint(owner, 'home', 'Home', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let space = (await dir.at(id))!
await dir.apply({
  entities: [{
    entity: { eid: '$recipes' },
    app: { space: id, slug: 'recipes', version: 1, access: 'private' },
    doc: { title: 'Recipe box' },
  }],
}, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
// A deployed app's notes are its release's (standing.ts): a deploy stages
// them with the release, then names the release on the app.
let eid = (await dir.app(space, 'recipes'))!.eid
let vocab = {
  $defs: {
    recipe: {
      component: true,
      description: 'A dish and its ingredients',
      properties: { serves: { type: 'number', description: 'People fed' } },
    },
    recipes: {
      tool: true,
      description: 'Find recipes by servings',
      input: { serves: { type: 'number' } },
      query: '.recipe.serves=$serves',
    },
  },
}
let release = async (notes: string) => {
  let source = `home/.releases/${eid}/${crypto.randomUUID()}`
  let staging = staged(r2RawObjects(env.BLOBS), {}, source)
  await staging.files.put(
    `${source}/${NOTES}`,
    new TextEncoder().encode(notes),
  )
  await staging.finish()
  await stamp(env, { entities: [{ entity: { eid }, app: { source } }] })
  let app = (await dir.app(space, 'recipes'))!
  await declared(env, space, app, {
    vocab: { $defs: { recipe: vocab.$defs.recipe } },
    tools: parseTools(vocab, ['recipe']),
  })
  return app
}
let app = await release(
  'Use grams. Include ingredient amounts in the instructions.',
)
let store = operatorMemory()
let asked: Request[] = []
let names = new Map<string, string>()
let call = (name: string, args: object): Item[] => {
  let id = crypto.randomUUID()
  names.set(id, name)
  return [{ kind: 'call', id, name, args: JSON.stringify(args) }]
}
let say = (text: string): Item[] => [{ kind: 'assistant', text }]
// The oracle's ask is the one its persona heads, under whatever id it has.
let ORACLED = /^# \S+ Oracle$/m
let script = (req: Request): Item[] => {
  let text = String(req.instructions)
  let oracle = ORACLED.test(text)
  let fork = /fork of (?:the|this) conversation/.test(JSON.stringify(req.items))
  let last = req.items.at(-1)!
  let outcome = last.kind == 'result'
    ? last.output
    : req.items.findLast((item) => item.kind == 'user')?.text ?? ''
  if (outcome.includes('recipe oracle says:')) {
    return say(
      'Your recipes use grams, with amounts repeated in the instructions.',
    )
  }
  if (last.kind == 'result') {
    if (names.get(last.id) == 'graph_apply') {
      return say(
        'The recipe oracle says: use grams, with amounts in the instructions.',
      )
    }
    return say(
      fork
        ? 'Consulting the recipe oracle.'
        : 'Checking how your recipes are kept.',
    )
  }
  if (oracle) {
    return text.includes('Use grams.')
      ? call('graph_apply', {
        self: true,
        bundles: [{
          entity: { eid: short(oracleOf(owner, app.eid)) },
          content: {
            body:
              'Recipes use grams; repeat ingredient amounts in instructions.',
          },
        }],
      })
      : say('No recipe notes found.')
  }
  if (fork && outcome.includes('How should I write recipe amounts?')) {
    return call('spawn', {
      topic: 'home/recipes',
      prompt: 'How should recipe amounts be written?',
    })
  }
  if (outcome.includes('How should I write recipe amounts?')) {
    return call('fork', {
      title: 'Find recipe amount conventions',
    })
  }
  return say('Waiting for the oracle answer.')
}
let operator = operating(
  store,
  env,
  operatorModel((req) => {
    asked.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: script(req),
    })
  }),
)
let started = await askOperator(operator, { person: owner }, space, {
  say: 'How should I write recipe amounts?',
})
await drain(store)
let root = rootOf(space.eid, owner)
let [fork] = await store.g.read(line`.spawned.parent=${root}`)
let [oracle] = await store.g.read(line`.spawned.parent=${fork.entity.eid} *`)
let rootAsk = asked[0]
let forkAsk = asked.find((r) =>
  /fork of (?:the|this) conversation/.test(JSON.stringify(r.items))
)!
let oracleAsk = asked.find((r) => ORACLED.test(String(r.instructions)))!
let [learned] = await store.g.get([oracleOf(owner, app.eid)])
let drawn = await conversationOf(store, '/at', started.session)

test('a conversation stays small while its fork obtains an answer from the app oracle', () => {
  assertStringIncludes(
    rootAsk.turnContext?.flatMap((i) => i.kind == 'instruction' ? [i.text] : [])
      .join('\n') ?? '',
    `${
      short(oracleOf(owner, app.eid))
    } app home/recipes: Recipe box, holds recipes; does recipes; its notes say how
    - kind recipe: recipe{serves}`,
  )
  assertEquals(promptOf(rootAsk).includes('Use grams.'), false)
  assertEquals(rootAsk.instructions, forkAsk.instructions)
  assertStringIncludes(promptOf(forkAsk), 'app home/recipes: Recipe box')
  let rootTools = rootAsk.tools.map((t) => t.name)
  assertEquals(rootTools.includes('fork'), true)
  assertEquals(
    forkAsk.tools.map((t) => t.name),
    rootTools.filter((name) => name != 'fork'),
  )
  assertEquals(forkAsk.tools.some((t) => t.name == 'spawn'), true)
  assertEquals((oracle.session as Comp).persona, ORACLE)
  assertEquals((oracle.session as Comp).topic, oracleOf(owner, app.eid))
  assertEquals(oracleAsk.tools.some((t) => t.name == 'graph_apply'), true)
  assertStringIncludes(String(oracleAsk.instructions), 'Use grams.')
  assertStringIncludes(
    String(oracleAsk.instructions),
    'recipe{serves?: number (People fed)} — A dish and its ingredients',
  )
  assertStringIncludes(
    String(oracleAsk.instructions),
    'recipes(serves?: number) reads — Find recipes by servings',
  )
  assertEquals(
    drawn.html.includes('Your recipes use grams, with amounts repeated'),
    true,
    JSON.stringify(asked.map((r) => r.items.at(-1))),
  )
  assertEquals(
    (learned.content as Comp).body,
    'Recipes use grams; repeat ingredient amounts in instructions.',
  )
})

let ctx = await operatorContext(env, { person: owner }, space)
await meta(env).apply([{
  entity: { eid: crypto.randomUUID() },
  memory: { space: id },
  doc: { body: 'Use metric units throughout this space.' },
}], KERNEL)
await release('Use millilitres for liquids.')
await oracleMap(oracles, ctx, store.g, space)
let refreshed = await oracleContext(oracles, ctx, store.g, app.eid)
test('the compact map names app kinds and commands while the oracle supplies the properties', async () => {
  let map = await oracleMap(oracles, ctx, store.g, space, { shapes: false })
  let topic = await oracleTopic(
    oracles,
    ctx,
    store.g,
    short(oracleOf(owner, app.eid)),
  )
  assertEquals(topic, oracleOf(owner, app.eid))
  assertStringIncludes(
    map,
    'app home/recipes: Recipe box, kinds recipe; does recipes',
  )
  assertEquals(map.includes('recipe{serves}'), false)
  assertStringIncludes(refreshed, 'recipe{serves?: number (People fed)}')
})
let hidden = crypto.randomUUID()
await store.g.apply([
  {
    entity: { eid: hidden },
    topic: { name: 'hidden app' },
    doc: { title: 'Secret app' },
  },
  link(oracleOf(owner, space.eid), 'contains', hidden),
])
let spaceContext = await oracleContext(oracles, ctx, store.g, space.eid)

test('consulting again refreshes sources without replacing what the oracle learned', () => {
  assertStringIncludes(refreshed, 'Use millilitres for liquids.')
  assertStringIncludes(
    refreshed,
    'Recipes use grams; repeat ingredient amounts',
  )
  assertEquals(refreshed.includes('Use grams.'), false)
  assertStringIncludes(refreshed, 'Use metric units throughout this space.')
})

test('the space oracle knows its preferences and outlines only apps in reach', () => {
  assertStringIncludes(spaceContext, 'Use metric units throughout this space.')
  assertStringIncludes(spaceContext, 'home/recipes')
  assertEquals(spaceContext.includes('Secret app'), false)
})

test('an oracle can only open a topic within the current reach', async () => {
  await assertRejects(
    () => oracleContext(oracles, ctx, store.g, crypto.randomUUID()),
    Error,
    'outside your reach',
  )
})

// Stored instruction snapshots are what the conversation displays too.
let kept = await store.g.read(line`.entry.session=${root} *`)
let sent = String(
  await instructionsOf(store.g, kept.find((b) => b.ask)?.sending as Comp),
)
test('the system prompt saved beside the conversation is the one the model received', () => {
  assertEquals(sent, rootAsk.instructions)
})

// The turn right after a change may carry the map the conversation was last
// given, where the rest of its context is ready first; the fresh map is kept
// for the next (@yaks/operator/operator-telling `turnItems`).
test('an app title change reaches the Operator by the second turn after it', async () => {
  await stamp(env, {
    entities: [{ entity: { eid }, doc: { title: 'Family recipes' } }],
  })
  for (let say of ['Thanks.', 'Thanks again.']) {
    await askOperator(operator, { person: owner }, space, { say })
    await drain(store)
  }
  let after = asked.filter((r) => r.conversation == root).at(-1)!
  assertEquals(after.instructions, rootAsk.instructions)
  assertStringIncludes(promptOf(after), 'app home/recipes: Family recipes')
})

// Every entity the context names is named by its short id, which the tools
// take back (T-145034).
let UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
test('the context names entities by short id, never a full uuid', () => {
  let said = [rootAsk, forkAsk, oracleAsk].flatMap((r) => [
    ...String(r.instructions).split('\n'),
    promptOf(r),
  ])
  assertEquals(said.filter((l) => UUID.test(l)), [])
})

let resolved = await oracleTopic(oracles, ctx, store.g, app.eid)
await store.g.apply([{
  entity: { eid: app.eid },
  topic: { name: 'legacy recipes' },
  content: { body: 'Learned with an unknown reader.' },
}], { trusted: true })
let current = await oracleContext(oracles, ctx, store.g, app.eid)

test('an existing session topic resolves to its reader’s fresh projection', () => {
  assertEquals(resolved, oracleOf(owner, app.eid))
  assertEquals(current.includes('Learned with an unknown reader.'), false)
  assertStringIncludes(current, 'Use millilitres for liquids.')
})

let old = operatorMemory()
let durable = { ...old, marks: { get: () => undefined } }
let before = owned(durable)
await oracleContext(oracles, ctx, old.g, app.eid)
let after = owned(durable)
test('compiling an oracle leaves a durable store’s unfinished ownership pass in effect', () => {
  assertEquals([before, after], [false, false])
})

let second = crypto.randomUUID()
await dir.apply({
  entities: [{
    entity: { eid: crypto.randomUUID() },
    member: { space: space.eid, person: second, role: 'editor' },
  }],
}, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
let secondContext = await operatorContext(env, { person: second }, space)
let secondMap = await oracleMap(oracles, secondContext, store.g, space)
let secondOracle = await oracleContext(oracles, secondContext, store.g, app.eid)
let projectionDoor = operatorApi(store, state(), {
  seat: () => Promise.resolve(null),
})
let projectionRead = async (person: string, q: string) => {
  let response = await projectionDoor.answer(
    new Request('https://builder/api/query?q=' + encodeURIComponent(q)),
    { person, space: space.eid },
  )
  assertEquals(response.status, 200)
  return await response.json() as { entity: { eid: string }; owner?: Comp }[]
}

let rows = await store.g.read(line`.operator_oracle.person=${owner}&*`)
let ids = rows.map((b) => b.entity.eid).join(',')
let mine = await projectionRead(owner, `.entity.eid=${ids}&*`)
let theirs = await projectionRead(second, `.entity.eid=${ids}&*`)
let secondRows = await store.g.read(line`.operator_oracle.person=${second}&*`)
let otherRows = await projectionRead(
  owner,
  `.entity.eid=${secondRows.map((b) => b.entity.eid).join(',')}&*`,
)

test('generated topics, sources and contains links belong only to the reader whose reach read them', () => {
  assertEquals(rows.filter((b) => b.topic).length, 2)
  assertEquals(rows.filter((b) => b.doc && !b.topic).length, 2)
  assertEquals(rows.filter((b) => b.contains).length, 4)
  assertEquals(rows.every((b) => (b.owner as Comp).person == owner), true)
  assertEquals(
    mine.length,
    rows.length,
  )
  assertEquals(theirs, [])
  assertStringIncludes(secondMap, short(oracleOf(second, app.eid)))
  assertStringIncludes(secondOracle, 'Use millilitres for liquids.')
  assertEquals(
    secondOracle.includes('Recipes use grams; repeat ingredient amounts'),
    false,
  )
  assertEquals(otherRows, [])
  let names = rows.filter((b) => b.topic).map((b) => (b.topic as Comp).name)
  assertEquals(
    secondRows.filter((b) => b.topic).some((b) =>
      names.includes((b.topic as Comp).name)
    ),
    false,
  )
})
