import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { integrationEid, known } from '@yaks/connections'
import { platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { connectionsOf, ctxOf } from './connections.ts'
import { KERNEL } from '@yaks/store/meta'
import { keepListings } from '@yaks/connections/connection-catalog'
import { operating } from './operator-lent.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'

let { env } = platform('operator-connections')
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID()
let headers = { 'x-yak-person': person, 'x-yak-role': 'owner' }
let eid = await dir.mint(person, 'catalog', 'Catalog', headers)
let space = (await dir.at(eid))!
let integration = {
  name: 'stream-library',
  title: 'Stream Library',
  hosts: ['www.googleapis.com'],
  categories: ['video'],
  tagline: 'Watch and publish videos.',
  description: 'Channels and livestreams.',
  details: 'Read thumbnails, titles, descriptions and playlist series.',
  site: 'https://stream-library.example',
  docs: 'https://stream-library.example/api',
  connects: 'signin',
  broker: { name: 'nango', integration: 'stream-library' },
}
await dir.apply({
  entities: [{
    entity: { eid: integrationEid(integration.name) },
    integration,
    unchecked: {},
  }],
}, KERNEL)
// Nango lists it, so a connections page can add it.
await keepListings(env, [{
  name: integration.name,
  title: integration.title,
  logo: '',
  categories: ['video'],
  hosts: ['www.googleapis.com'],
  connects: 'signin',
}])
let operator = operating(
  operatorMemory(),
  env,
  operatorModel((req) =>
    Promise.resolve({ id: crypto.randomUUID(), model: req.model, items: [] })
  ),
)
let tools = await operator.tools({ person }, space)
let catalog = await tools.run('integration_list', {
  words: 'livestreams series',
})
let stranger = crypto.randomUUID()
await dir.apply({
  entities: [{
    entity: { eid: stranger },
    person: {},
  }, {
    entity: { eid: crypto.randomUUID() },
    member: { space: eid, person: stranger, role: 'viewer' },
  }],
}, KERNEL)
let viewer = await operator.tools({
  person: stranger,
}, space)

await tools.run('app_new', { slug: 'videos', title: 'Videos' })
await tools.run('connection_need', {
  app: 'videos',
  integration: integration.name,
  why: { does: 'Lists your videos.' },
})
let connections = await tools.run('connection_list', {})
let page = await connectionsOf(env, space, person)
let wanted = page.list.find((c) => c.integration == integration.name)!
let source = 'export let sync = async (videos, save) => save(videos)\n'
await tools.run('app_files', {
  app: 'videos',
  path: 'sync.js',
  content: source,
})
let files = await tools.run('app_files', {
  app: 'videos',
  op: 'read',
  path: 'sync.js',
})

test('an Operator finds an unconnected catalog service by its integration details and reads its full description', () => {
  for (
    let text of [
      integration.title,
      integration.tagline,
      integration.description,
      integration.details,
      integration.site,
      integration.docs,
      integration.connects,
      integration.broker.name,
      'unchecked',
    ]
  ) assertStringIncludes(catalog, text)
})

test('the requested connection appears on the person’s Connections page while its app code can be built', () => {
  assertEquals(wanted.held, false)
  assertEquals(wanted.apps.map((a) => a.slug), ['videos'])
  assertEquals(wanted.face.details, integration.details)
  assertEquals(wanted.keyed, false)
  assertStringIncludes(connections, integration.name)
  assertStringIncludes(connections, ': unconnected;')
  assertStringIncludes(files, source.trim())
})

let failures = await Promise.all([
  tools.run('store_connection_need', {
    app: 'videos',
    owner: stranger,
    integration: integration.name,
  }),
  viewer.run('connection_need', {
    app: 'videos',
    integration: integration.name,
  }),
].map((run) => run.catch((e) => String(e))))

test('Operator connection tools cannot request for another person or write for a viewer', () => {
  assertStringIncludes(
    failures[0],
    'owner must be the selected space or the caller',
  )
  assertStringIncludes(failures[1], 'There is no tool called connection_need')
})

test('store_connection_need reuses an owner ask and links the named app with the existing integration fields', async () => {
  let integration = 'archive-login'
  let fields = [
    { name: 'username', label: 'Username', shown: true },
    { name: 'password', label: 'Password' },
  ]
  let told = await tools.run('store_connection_need', {
    integration,
    fields,
    why: { does: 'Lists your videos.' },
  })
  // With no steps given, the Operator hears what the person will be missing.
  assertStringIncludes(told, 'will see no steps to get it')
  let matching = async () =>
    (await connectionsOf(env, space, person)).list
      .filter((c) => c.integration == integration)
  let [ask] = await matching()
  assertEquals(ask.apps, [])
  await tools.run('store_connection_need', {
    integration,
    app: 'videos',
    fields: [{ name: 'username', label: 'Email' }, fields[1]],
    why: { does: 'Lists your videos.' },
  })
  let again = await matching()
  assertEquals(again.map((c) => [c.eid, c.apps.map((a) => a.slug)]), [
    [ask.eid, ['videos']],
  ])
  assertEquals(
    (await known(ctxOf(env).graph.read, integration))?.fields,
    fields,
  )
})

test('asking for a built integration uses its catalog entry even with custom metadata', async () => {
  let integration = 'elevenlabs'
  let read = ctxOf(env).graph.read
  let before = await known(read, integration)
  assertEquals(before?.built, true)
  let args = { integration, app: 'videos', why: { does: 'Lists your videos.' } }
  await tools.run('store_connection_need', args)
  let matching = async () =>
    (await connectionsOf(env, space, person)).list
      .filter((c) => c.integration == integration)
  let [ask] = await matching()
  await tools.run('store_connection_need', {
    ...args,
    title: 'Replacement',
    hosts: ['example.test'],
    image: 'https://example.test/icon',
  })
  assertEquals((await matching()).map((c) => c.eid), [ask.eid])
  assertEquals(await known(read, integration), before)
})
