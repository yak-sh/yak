import { equal, ok, test } from '@yaks/testing'
import { queryRefusal } from './query-refusal.ts'

test('asking an app store for .connection points to connection_list and store_connection_list', async () => {
  let advice = await queryRefusal(
    new Error('no component called connection'),
    '.connection',
    'acme/recipes',
  )
  equal(
    advice?.message.includes('store_connection_list(space: "acme")'),
    true,
  )
  // The connector's connection_list is addressed by space; it takes no owner.
  equal(advice?.message.includes(' connection_list(space: "acme")'), true)
  equal(advice?.message.includes('owner:'), false)
})

test('asking the directory for .chat_account names the stores that hold it', async () => {
  let advice = await queryRefusal(
    new Error('no component called chat_account'),
    '.chat_account',
    'yak/platform',
  )
  equal(advice?.message.includes('app: "<space slug>/<app slug>"'), true)
  equal(advice?.message.includes('self: true'), true)
})

test('query advice describes reads without a transport-specific tool name', async () => {
  for (let word of ['face_index_batch', 'is', 'id', 'app']) {
    let advice = await queryRefusal(
      new Error(`no component called ${word}`),
      `.${word}`,
      'acme/recipes',
    )
    equal(advice?.message.includes('graph_show'), false)
    equal(advice?.message.includes('graph_schema'), false)
    equal(advice?.message.includes('graph_query'), false)
  }
})

test('Operator query advice does not embed the MCP query tool name', async () => {
  for (let word of ['chat', 'session']) {
    let advice = await queryRefusal(
      new Error(`no component called ${word}`),
      `.${word}`,
      'acme/recipes',
    )
    equal(advice?.message.includes('graph_query'), false)
    equal(advice?.message.includes('self: true'), true)
  }
})

test('sort advice follows an order that names the unknown word, not any order', async () => {
  let advised = async (line: string) =>
    (await queryRefusal(
      new Error('no component called deployed'),
      line,
      'yak/platform',
    ))?.message.includes('To sort by a property') ?? false
  equal(await advised('.app .order=-deployed'), true)
  equal(await advised('.app&.deployed&.order=-created.at'), false)
  equal(await advised('.app.slug=notes&.deployed'), false)
})

test('.deployed in the platform store points at deploy rows and their time', async () => {
  let advice = await queryRefusal(
    new Error('no component called deployed (closest declared: .deploy)'),
    '.app&.deployed',
    'yak/platform',
  )
  ok(advice?.message.includes('created.at'), advice?.message)
})

test('asking an app for .claim points to the Operator store, not vocab.json', async () => {
  let advice = await queryRefusal(
    Object.assign(new Error('no component called claim'), { name: 'Unknown' }),
    '.task .claim',
    'checks/notes',
  )
  let said = JSON.stringify(advice)
  ok(said.includes("component in the space's Operator store"), said)
  ok(!said.includes('vocab.json'), said)
})

test('asking the directory for .bug says the trackers hold it and what reads them', async () => {
  let advice = await queryRefusal(
    new Error(
      'no component called bug — no property has that name either; the nearest declared: .bcc',
    ),
    '.bug.last>2026-12-25T09:20:00Z',
    'yak/platform',
  )
  equal(advice?.detail.commands.map((c) => c.name), [
    'admin_errors',
    'bug_show',
    'app_errors',
  ])
})

test('asking the directory for .release points at deploy rows, not at a property of that name', async () => {
  let asked = (line: string, message: string) =>
    queryRefusal(
      Object.assign(new Error(message), { name: 'Unknown' }),
      line,
      'yak/platform',
    )
  let alone = '.release is a property, not a component — try ' +
    '`.demo.release` (a store) or `.tool_refusal.release` (one refusal)'
  for (
    let [line, message] of [
      ['.release', alone],
      ['.release.app=x', 'no component called release (closest declared: .x)'],
    ]
  ) {
    let advice = await asked(line, message)
    ok(advice?.message.includes('q: ".deploy '), advice?.message)
    equal(advice?.corrections, false)
  }
  // Beside a component that has the property, it is that component's.
  equal(await asked('.tool_refusal.tool=x&.release=y', alone), undefined)
})
