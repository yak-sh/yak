import { equal, test, throws } from '@yaks/testing'
import type { Action } from './behavior.ts'
import {
  featureOf,
  inventory,
  pagesRead,
  reached,
  recall,
  shownOf,
} from './feature.ts'

let call = (name: string, args: Action['args'] = {}, ok = true): Action => ({
  name,
  args,
  ok,
})
let hits = (key: string, ...actions: Action[]) =>
  reached(featureOf(key), actions)

test('coverage counts new declarations and names those with no ask', () => {
  let got = inventory({
    features: [
      { key: 'tool:space_sell', asks: ['Set us up to take cards.'] },
      { key: 'guide:selling', asks: [] },
      { key: 'part:@yaks/ui/Modal', asks: [] },
    ],
    guideAsks: [{
      page: 'selling',
      say: 'Take donations by card.',
      needs: ['tool:space_sell', 'component:donation'],
    }],
  })
  equal(got.covered, { total: 3, asked: 2, missing: ['part:@yaks/ui/Modal'] })
  equal(got.asks.map((a) => a.needs), [
    ['tool:space_sell'],
    ['tool:space_sell', 'component:donation'],
  ])
})

test('a payment tool is a hit even if the agent did not open the payment guide', () => {
  let ask = { say: 'Set up card payments.', needs: ['tool:space_sell'] }
  let actions = [call('space_sell', {}, false)]
  equal(
    recall([featureOf('tool:space_sell')], [{ ask, actions, tokens: 10 }]),
    {
      needed: 1,
      reached: 1,
      missed: [],
      tokens: 10,
    },
  )
  equal(pagesRead(actions), [])
  let read = call('guide', { page: 'selling.md' })
  equal(pagesRead([read, read]), ['selling'])
  equal(hits('tool:space_sell', read), false)
  equal(
    hits('tool:space_sell', call('tool_load', { names: ['space_sell'] })),
    false,
  )
  throws(() =>
    inventory({ features: [], guideAsks: [] }, [{
      ...ask,
      needs: ['guide:selling'],
    }])
  )
})

test('a written kit import counts but filenames, reads and lookalikes do not', () => {
  let write = (content: string) =>
    call('app_files', { files: [{ path: 'main.tsx', content }] })
  equal(
    hits(
      'part:@yaks/ui/Table',
      write("import { Table as OrderList } from '@yaks/ui/parts'"),
    ),
    true,
  )
  equal(
    hits(
      'part:@yaks/ui/Table',
      write("import { Button as Table } from '@yaks/ui'"),
    ),
    false,
  )
  equal(
    hits('part:@yaks/ui/Table', write("import { Table } from '@yaks/ui-kit'")),
    false,
  )
  equal(
    hits(
      'package:@yaks/ui',
      call('app_files', { op: 'read', path: '@yaks/ui' }),
    ),
    false,
  )
  equal(
    hits(
      'file:notes.md',
      call('code_mode', {
        script: "await fs.writeFile('/tmp/notes.md', 'test')",
      }),
    ),
    false,
  )
})

test('an ability or app role needs the chosen value, not just its tool', () => {
  let write = call('role_set', {
    abilities: [{ act: 'write', query: '.order' }],
  })
  equal(hits('ability:write', write), true)
  equal(hits('ability:read', write), false)
  equal(
    hits('role:viewer', call('member_add', { app: 'orders', role: 'viewer' })),
    true,
  )
  equal(hits('role:viewer', call('member_add', { role: 'viewer' })), false)
  equal(
    hits('component:wake', call('graph_apply', { bundles: [{ wake: {} }] })),
    true,
  )
  equal(hits('component:wake', call('graph_query', { q: '.wake' })), false)
})

test('a kept sitting is read back as the last run of its ask, and a changed hash makes it due', async () => {
  let { open } = await import('./testing.ts')
  let { due, lastOf, sittingRow } = await import('./feature.ts')
  let g = await open()
  let ask = { say: 'Email me each order', needs: ['guide:mail'] }
  let other = { say: 'Show stops on a map', needs: ['package:@yaks/maps'] }
  await g.apply([{
    entity: { eid: crypto.randomUUID() },
    ...sittingRow({
      ...ask,
      shown: 's',
      missed: ['guide:mail'],
      pagesRead: [],
      actions: [{ name: 'app_new', args: {}, ok: true }],
      reply: 'Made it.',
      requests: 2,
      usage: { input_tokens: 10, output_tokens: 2 },
    }, {
      door: 'connected',
      model: 'm',
      hash: 'h1',
      at: '2026-12-26T00:00:00.000Z',
    }),
  }])
  let kept = await g.read('.sitting.door=connected&.sitting.model=m')
  let last = lastOf(kept.map((b) => b.sitting as never))
  equal(last, {
    [ask.say]: { hash: 'h1', at: '2026-12-26T00:00:00.000Z', pages: [] },
  })
  let said = (asks: { say: string }[]) => asks.map((a) => a.say)
  equal(
    said(due([ask, other], last, { [ask.say]: 'h1', [other.say]: 'x' }, 0)),
    [other.say],
  )
  equal(
    said(due([ask, other], last, { [ask.say]: 'h2', [other.say]: 'x' }, 0)),
    [ask.say, other.say],
  )
})

test('a sitting rests on the tool it needed and the pages it read, not on others', () => {
  let ask = {
    say: 'Email me each order',
    needs: ['tool:mail_send'],
    page: 'mail',
  }
  let shown = (says: string, texts: Record<string, string>) =>
    JSON.stringify(
      shownOf(ask, ['overview'], {
        features: [{ key: 'tool:mail_send', says }],
        texts,
      }),
    )
  let texts = { mail: '1', overview: '1', maps: '1' }
  let was = shown('Sends.', texts)
  equal(shown('Sends.', { ...texts, maps: '2' }), was)
  equal(shown('Sends mail.', texts) == was, false)
  equal(shown('Sends.', { ...texts, mail: '2' }) == was, false)
  equal(shown('Sends.', { ...texts, overview: '2' }) == was, false)
})
