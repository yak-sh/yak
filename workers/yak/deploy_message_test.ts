// A release says what it changed and why, and the next agent at the app reads
// it: app_files list and read end with the newest releases' messages,
// app_versions lists each under its version, and a copy updated from its
// publisher carries the messages of the releases it crossed.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { line } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import { connector, kernel, meta, seed, unique } from './probe.ts'

let k = await kernel()
let space = unique('deploy-message')
let { cookie, eids } = await seed(k, [{ slug: space, apps: ['church'] }])
let agent = connector(k, cookie)
let app = { space, app: 'church' }
let deploy = async (page: string, message?: string) => {
  await agent.tool('app_files', {
    ...app,
    files: [{ path: 'index.html', content: page }],
  })
  await agent.tool('app_deploy', { ...app, ...message && { message } })
}
let first = 'Adds the home page with the service times.'
let second = 'Adds a Christmas services page.\n\nThe church asked for one ' +
  'page listing the Christmas Eve and Day services.'
await deploy('<h1>Locust Grove</h1>', first)
let name = unique('church')
await agent.tool('app_publish', { ...app, name })
await agent.tool('app_install', { space, name, as: 'copy' })
await deploy('<h1>Locust Grove Christmas</h1>', second)
let absent = await agent.call('tools/call', {
  name: 'app_deploy',
  arguments: app,
})
let blank = await agent.call('tools/call', {
  name: 'app_deploy',
  arguments: { ...app, message: ' \n ' },
})
let guessed = await agent.call('tools/call', {
  name: 'app_deploy',
  arguments: { ...app, note: 'Adds the Christmas services page.' },
})
let third = '!'
await deploy('<h1>Locust Grove</h1>', third)
await agent.tool('app_publish', { ...app, name })
await agent.tool('app_update', { space, app: 'copy' })
let versions = await agent.tool('app_versions', app)
let list = await agent.answer('app_files', { ...app, op: 'list' })
let read = await agent.answer('app_files', { ...app, op: 'read' })
let copy = await agent.tool('app_versions', { space, app: 'copy' })
let releases = await meta(k).query(line`.deploy.app=${eids[`${space}/church`]}`)
let [latest] = releases.filter((row) =>
  (row.deploy as Comp | undefined)?.version == 3
)
let [commit] = await meta(k).query(
  line`.entity.eid=${String((latest.deploy as Comp)?.commit)}`,
)
let [split] = await meta(k).query(
  line`.entity.eid=${String((latest.deploy as Comp)?.app_commit)}`,
)
let clone = '/.git/info/refs?service=git-upload-pack'
let guests = await k.at(`${space}.yaks.app`, clone, {
  headers: { 'git-protocol': 'version=2' },
})
let members = await k.at(`${space}.yaks.app`, clone, {
  headers: { cookie, 'git-protocol': 'version=2' },
})
let advertisement = await members.text()
await guests.body?.cancel()
await k.stop()

test('missing and blank release messages are refused with guidance', () => {
  for (let reply of [absent, blank, guessed]) {
    assert(reply.isError)
    assertStringIncludes(
      reply.content[0].text,
      'Pass a nonblank string in message.',
    )
    assertStringIncludes(reply.content[0].text, 'Write what changed and why')
  }
})

test('a release points to its SHA-keyed commit with a tree and parent', () => {
  assert(/^[0-9a-f]{40}$/.test(commit.entity.eid))
  assertEquals((commit.commit as Comp)?.target, eids[space])
  assertEquals((commit.commit as Comp)?.message, third)
  assert(/^[0-9a-f]{40}$/.test(String((commit.commit as Comp)?.tree)))
  assert(/^[0-9a-f]{40}$/.test(String((commit.commit as Comp)?.parent)))
  assertEquals((split.commit as Comp).origin, commit.entity.eid)
  assertEquals((split.commit as Comp).tree, (latest.deploy as Comp).tree)
  assertEquals((latest.deploy as Comp)?.message, undefined)
})

test('the space clone uses the authenticated Git door', () => {
  assertEquals(guests.status, 401)
  assertEquals(members.status, 200)
  assertStringIncludes(advertisement, '# service=git-upload-pack')
})

test('app_versions shows each release with its message whole', () => {
  assertStringIncludes(versions, `v1 `)
  assertStringIncludes(versions, `  ${first}`)
  assertStringIncludes(versions, `  ${third}`)
  assertStringIncludes(
    versions,
    '  Adds a Christmas services page.\n\n  The church asked',
  )
})

test('an agent reading the app reads what the latest releases changed', () => {
  for (let said of [list, read]) {
    assertStringIncludes(said.text, `v2 `)
    assertStringIncludes(said.text, second)
    assertStringIncludes(said.text, first)
    let releases = (said.value as {
      releases: { version: number; message: string }[]
    }).releases
    assertEquals(releases.map((r) => [r.version, r.message]), [
      [3, third],
      [2, second],
      [1, first],
    ])
  }
})

test("a copy's releases say what its publisher's said", () => {
  assertStringIncludes(copy, `  ${first}`)
  assertStringIncludes(copy, '  v2:\n  Adds a Christmas services page.')
  assertStringIncludes(copy, `  v3:\n  ${third}`)
})
