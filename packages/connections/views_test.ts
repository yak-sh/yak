import { equal, ok, test } from '@yaks/testing'
import { define } from '@yaks/render'
import { views as generic } from '@yaks/render/views'
import { views as secrets } from '@yaks/secrets/views'
import { secretsDoc } from '@yaks/secrets/vocab'
import { views as docs } from '@yaks/doc/views'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { loadVocab } from '@yaks/vocab'
import { show } from '../cli/terminal.ts'
import { connectionsDoc } from './vocab.ts'
import { integrationEid } from '@yaks/connections/identity'
import { views } from '@yaks/connections/views'

let vocab = loadVocab([connectionsDoc, secretsDoc, docDoc, edgeDoc], [
  edgeKeywords,
])
let registry = define([
  ...secrets.renderers,
  ...docs.renderers,
  ...views.renderers,
  ...generic.renderers,
])

test('a connection draws its integration, account, standing and using apps', async () => {
  let openai = '88a02620-b31f-821a-82ee-3365eeb6ae5b'
  equal(integrationEid('openai'), openai)
  let app = { entity: { eid: 'app' }, doc: { title: 'Trip planner' } }
  for (
    let [integration, account, marks, used, expected] of [
      [
        'openai',
        'jeff@yak.sh',
        { answered: {} },
        false,
        'OpenAI · jeff@yak.sh · Connected',
      ],
      ['unknown', null, { unheld: true }, false, 'unknown · Not Connected'],
      [
        'openai',
        null,
        { refused: { reason: 'Revoked.' } },
        true,
        'OpenAI · Not Connected · used by Trip planner',
      ],
    ] as const
  ) {
    let { unheld, ...said } = marks as typeof marks & { unheld?: true }
    let b = {
      entity: { eid: 'connection' },
      connection: { integration, account },
      secret: {
        name: 'PRIVATE_KEY',
        ...unheld ? {} : { value: 'PRIVATE_VALUE' },
      },
      ...said,
      doc: { title: 'Secret title', body: 'PRIVATE_BODY' },
    }
    let service = {
      entity: { eid: openai },
      integration: { name: 'openai', title: 'OpenAI' },
    }
    let link = {
      entity: { eid: 'link' },
      edge: { from: 'app', to: 'connection' },
      uses: {},
    }
    let lines: string[] = []
    await show(
      { tui: false, out: (line) => lines.push(line) },
      registry,
      vocab,
      used ? [b, link] : [b],
      {},
      {
        lookup: (eids) =>
          [service, app].filter((b) => eids.includes(b.entity.eid)),
        query: () => [],
      },
    )
    equal(lines[0].split('\n')[0], expected)
    ok(!lines[0].includes('PRIVATE'))
    ok(!lines[0].includes('Secret title'))
  }
})
