import { connectionsDoc } from './mod.ts'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { graph, mint } from '@yaks/graph'
import type { Line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { secretsDoc } from '@yaks/secrets'
import { equal, test } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { connectionReads } from './connection-reads.ts'
import { type Directory, directoryRows } from '../directory/directory.ts'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Meta } from '@yaks/store/meta'
import type { Row } from '@yaks/platform/directory-row'
import { platformDoc } from '@yaks/platform/vocab'

let people: VocabDoc = {
  $defs: { person: { component: true, type: 'object', properties: {} } },
}
let vocab = loadVocab(
  [platformDoc, people, edgeDoc, secretsDoc, connectionsDoc],
  [edgeKeywords],
)
let g = graph({ vocab, storage: ram(vocab), plugins: [edges(vocab)] })
let written: Record<string, string>[] = []
let reads = connectionReads({
  meta: () =>
    ({
      query: async (q: Line) => await g.read(q),
      apply: async (rows, headers = {}) => {
        written.push(headers)
        return await g.apply(rows, { trusted: true })
      },
    }) as Meta,
  directory: () =>
    directoryRows(
      {
        query: async (q) =>
          (await g.read(q)).map((row) => ({
            ...row as Row,
            policy: { revision: 0 },
          })),
        apply: async (rows) => await g.apply(rows, { trusted: true }),
      } as Parameters<typeof directoryRows>[0],
    ) as unknown as Directory,
})

let [person, space, app, mine, refused, ours] = Array.from({ length: 6 }, mint)
let held = (eid: string, owner: string, integration: string, more = {}) => ({
  entity: { eid },
  connection: { owner, integration },
  secret: { value: 'handle' },
  ...more,
})
await g.apply([
  { entity: { eid: person }, person: {} },
  { entity: { eid: space }, space: { slug: 'ada' } },
  { entity: { eid: app }, app: { slug: 'notes', space } },
  held(refused, person, 'mail', { refused: { reason: 'revoked' } }),
  held(mine, person, 'mail'),
  held(ours, space, 'weather'),
  link(app, 'uses', ours),
  link(app, 'uses', mine),
], { trusted: true })

let asking = (role: Role) => ({
  person,
  dir: { role: () => Promise.resolve(role) },
})
let own = async (role: Role, integration: string) =>
  (await reads.ownConnection({}, asking(role), { eid: space }, integration))
    ?.entity.eid

test('a person’s own connection is one its service still accepts', async () => {
  equal(await own('viewer', 'mail'), mine)
})

test('a space’s connection is a person’s to use only when they own the space', async () => {
  equal(await own('viewer', 'weather'), undefined)
  equal(await own('owner', 'weather'), ours)
})

test('a space keeps the connections it owns and names those its app uses', async () => {
  equal(await reads.spaceKeeps({}, space, ours), true)
  equal(await reads.spaceKeeps({}, space, mine), false)
  equal(
    await reads.spaceConnections(
      {},
      { eid: space } as Space,
      { eid: app } as App,
    ),
    ['weather'],
  )
})

test('the verbs write as the person acting, or as the host for nobody', async () => {
  let rows = [{ entity: { eid: mint() }, space: { slug: 'bob' } }]
  await reads.ctxOf({}, { person, role: 'owner' }).graph.apply(rows)
  await reads.ctxOf({}).graph.apply(rows)
  equal(written.splice(0), [
    { 'x-yak-person': person, 'x-yak-role': 'owner' },
    { 'x-yak-kernel': '1' },
  ])
})
