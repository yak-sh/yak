// A connection's stored status goes, and a refusal it stood for stays as the
// `refused` mark.
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { connectionsDoc } from '@yaks/connections'
import { secretsDoc } from '@yaks/secrets/vocab'
import { platformDoc } from '@yaks/platform/vocab'
import { connectionStatusRule, UNSAID } from './connection-status-move.ts'

test('a stored status goes, and a broken one becomes a refusal', async () => {
  let vocab = loadVocab([
    kernelDoc,
    platformDoc,
    secretsDoc,
    connectionsDoc,
    connectionStatusRule.source!,
  ])
  let g = graph({ vocab, storage: ram(vocab) })
  let row = (eid: string, status?: string, more = {}) => ({
    entity: { eid },
    connection: {
      integration: 'texts',
      owner: 'space',
      ...status ? { status } : {},
    },
    ...more,
  })
  await g.apply([
    { entity: { eid: 'space' }, space: { slug: 'ada' } },
    row('needed', 'needed'),
    row('connected', 'connected'),
    row('broken', 'broken'),
    row('said', 'broken', { refused: { reason: 'Token revoked.' } }),
    row('new'),
  ], { trusted: true, stamp: false })
  let moving = async () => {
    let rows = await g.read(connectionStatusRule.find)
    await g.apply(rows.flatMap((r) => connectionStatusRule.move(r)), {
      trusted: true,
    })
    return rows.length
  }
  equal([await moving(), await moving()], [4, 0])
  let after = await g.read(line`.connection&?refused&.order=entity.eid`)
  equal(
    after.map((b) => [
      b.entity.eid,
      (b.connection as { status?: string }).status ?? null,
      (b.refused as { reason?: string } | undefined)?.reason ?? null,
    ]),
    [
      ['broken', null, UNSAID],
      ['connected', null, null],
      ['needed', null, null],
      ['new', null, null],
      ['said', null, 'Token revoked.'],
    ],
  )
})
