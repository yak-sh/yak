// A space's mailbox moves onto its Gmail connections, once.
import { line, whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { connectionsDoc, integrationEid } from '@yaks/connections'
import { platformDoc } from '@yaks/platform/vocab'
import gmailDoc from '../../packages/platform/vocab/gmail-mailbox.vocab.json' with {
  type: 'json',
}
import type { VocabDoc } from '@yaks/vocab'
import { gmailMailboxRule } from './gmail-mailbox-move.ts'

let vocab = loadVocab([
  kernelDoc,
  platformDoc,
  connectionsDoc,
  gmailDoc as VocabDoc,
])
let g = graph({ vocab, storage: ram(vocab) })
let connection = (
  eid: string,
  owner: string,
  integration: string,
  status = 'needed',
  account?: string,
) => ({
  entity: { eid },
  connection: { owner, integration, status, ...account ? { account } : {} },
})
let box = (space: string, connection: string, address: string) => ({
  entity: { eid: `box-${space}` },
  gmail_mailbox: { space, app: `home-${space}`, connection, address },
})
await g.apply([
  { entity: { eid: 'yoder' }, space: { slug: 'yoder' } },
  { entity: { eid: 'grove' }, space: { slug: 'grove' } },
  { entity: { eid: 'home-yoder' }, app: { slug: 'home', space: 'yoder' } },
  { entity: { eid: 'home-grove' }, app: { slug: 'home', space: 'grove' } },
  {
    entity: { eid: integrationEid('gmail-mailbox') },
    integration: { name: 'gmail-mailbox', hosts: ['gmail.googleapis.com'] },
  },
  connection('yoder-gmail', 'yoder', 'gmail', 'connected', 'matt@x.test'),
  connection('yoder-box', 'yoder', 'gmail-mailbox'),
  box('yoder', 'yoder-box', 'matt@x.test'),
  connection('grove-gmail', 'grove', 'gmail', 'connected'),
  connection('grove-box', 'grove', 'gmail-mailbox'),
  box('grove', 'grove-box', 'menno@x.test'),
], { trusted: true, stamp: false })

let moving = async () => {
  let rows = await g.read(gmailMailboxRule.find)
  let read = (q: string) => g.read(whole(q)) as Bundle[]
  await g.apply(rows.flatMap((row) => gmailMailboxRule.move(row, read)), {
    trusted: true,
  })
  return rows.length
}

test('a mailbox moves onto the Gmail connection already its account, or retypes its own', async () => {
  assertEquals([await moving(), await moving()], [3, 0])
  let held = await g.read(
    line`.connection&.fields=entity.eid,connection.integration`,
  )
  assertEquals(
    held.map((
      b,
    ) => [b.entity.eid, (b.connection as { integration: string }).integration])
      .sort(),
    [['grove-box', 'gmail'], ['grove-gmail', 'gmail'], [
      'yoder-gmail',
      'gmail',
    ]],
  )
  let boxes = await g.read(line`.gmail_mailbox&*`)
  assertEquals(
    boxes.map((b) => (b.gmail_mailbox as { connection: string }).connection)
      .sort(),
    ['grove-box', 'yoder-gmail'],
  )
  assertEquals(
    (await g.read(
      line`.entity.eid=${integrationEid('gmail-mailbox')}&.integration`,
    )).length,
    0,
  )
})
