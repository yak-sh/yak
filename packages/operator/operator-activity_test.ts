import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { watchRecords } from './operator-watches.ts'
import { activitySource, operatorActivity } from './operator-activity.ts'

let person = mint()
let approval = `#${mint()}&.operator_approval&?verified&?declined`
let note =
  'When the request to share the reading list is answered, let the group know which books to bring.'
let watch = (query: string, note?: string) => ({
  entity: { eid: mint() },
  watch: { query, record_only: !note },
  wake: { note, for: person },
})
let rows = [
  watch(approval, note),
  watch('.meeting&*'),
  watch(approval, `Check ${approval}`),
  watch('.member', `Check the role for ${mint()}`),
  watch('.task.title="'),
  watch('.task', 'The daily pass over his Asks board.'),
  {
    ...watch('.meeting', 'Tell them when the meeting changes.'),
    doc: { title: 'Updates to your next meeting' },
    wake: { for: person, brief: 'Check their private calendar.' },
  },
]
let runs = watchRecords(
  {
    ...rows[0],
    watch: { ...rows[0].watch, tool: 'graph_query', args: { q: approval } },
  },
  '2026-12-01T09:15:00Z',
  `What changed (1 changed):\nchanged: ${JSON.stringify(rows[0])}`,
)
let { watching, activity } = await operatorActivity({
  read: (q) =>
    String(q).startsWith('.occurrence')
      ? runs
      : String(q).startsWith('.wake') || String(q).startsWith('.entity.eid')
      ? rows
      : [],
  get: () => [],
}, person)

test('Watching names the approval and keeps a long instruction whole', () => {
  equal(watching[0].title, note)
  equal(
    watching[0].detail,
    'Follows up when the request is approved or declined.',
  )
})

test('a watch without a note describes the subject and what it records', () => {
  equal(watching[1].title, 'Watching for meeting updates')
  equal(watching[1].detail, 'Records meeting updates in Activity.')
})

test('a watch with the query in its instructions still names the request in words', () => {
  equal(watching[2].title, 'Watching for an approval decision')
  equal(watching[2].detail, watching[0].detail)
})

test('an id in a note or an unreadable query gives way to a plain description', () => {
  equal(watching[3].title, 'Watching for membership changes')
  equal(watching[4].title, 'Watching for changes')
})

test('Activity keeps instructions, tool arguments and changed rows out of a firing notice', () => {
  equal(activity[0].title, 'A watch fired')
  equal(activity[0].detail, undefined)
})

test('Watching addresses the reader and keeps helper instructions private', () => {
  equal(watching[5].title, 'The daily pass over the Asks board.')
  equal(watching[6].title, 'Updates to your next meeting')
  equal(watching[6].detail, 'Watches for meeting updates and follows up.')
})

let say = (body: string) => ({ entity: { eid: mint() }, content: { body } })
let give = mint(), brick = mint(), parent = mint()
let receipt = (
  child: string,
  seq: number,
  body: string,
  outcome?: string,
) => ({
  ...say(body),
  delivery: { child, through: mint(), outcome },
  entry: { session: parent },
  created: { at: `2026-12-21T19:00:${String(seq).padStart(2, '0')}Z` },
})
let finished = 'The Give page is live. Checkout works.'
let progress = receipt(give, 1, 'I’m moving checkout to the website.')
let final = receipt(give, 2, finished, 'settled')
let echo = receipt(give, 3, finished, 'settled')
let quiet = receipt(give, 4, '', 'settled')
let quietMarker = receipt(give, 5, ' [NO_REPLY]\n', 'settled')
let failed = receipt(give, 6, '(listening)', 'failed')
let another = receipt(brick, 7, finished, 'settled')
let corrected = receipt(give, 8, 'The Give page is live. Checks are pending.')
let helper = mint()
let helperReceipt = receipt(helper, 9, 'Helper closed (quiet).', 'settled')
let forkReports = [
  corrected,
  another,
  failed,
  quietMarker,
  quiet,
  echo,
  final,
  progress,
]
let reportFixture = {
  read: (q: unknown) =>
    String(q).startsWith('.delivery')
      ? [helperReceipt, ...forkReports]
      : String(q).startsWith(`.entry.session=${helper}`)
      ? [say('I found the ledger.')]
      : String(q).startsWith(`.entry.session=${give}`)
      ? [say(finished)]
      : [],
  get: () =>
    [give, brick].map((eid) => ({
      entity: { eid },
      fork: { request: mint() },
      doc: { title: 'Site work' },
    })),
}

test('Activity keeps each distinct fork report and only one copy of its echo', async () => {
  let { activity } = await operatorActivity(reportFixture, person)
  equal(
    activity.filter((row) => row.detail && row.open != helper).map((row) => [
      row.id,
      row.detail,
    ]),
    [
      [corrected.entity.eid, corrected.content.body],
      [another.entity.eid, finished],
      [echo.entity.eid, finished],
      [progress.entity.eid, progress.content.body],
    ],
  )
  equal(
    activity.find((row) => row.id == helperReceipt.entity.eid)?.detail,
    'I found the ledger.',
  )
})

test('Activity omits quiet receipts, not a failure from the same child', async () => {
  let { activity } = await operatorActivity(reportFixture, person)
  equal(
    activity.filter((row) => row.open == give).map((row) => [
      row.id,
      row.standing,
    ]),
    [
      [corrected.entity.eid, 'done'],
      [failed.entity.eid, 'failed'],
      [echo.entity.eid, 'done'],
      [progress.entity.eid, 'done'],
    ],
  )
})

test('Activity omits a request that got only the listening marker, not a failed request', async () => {
  let request = () => ({ entity: { eid: mint() }, doc: { title: 'Check it' } })
  let passed = request(), broke = request()
  let answer = (request: string) => ({
    entity: { eid: mint() },
    operator_answer: { request, text: '(listening)' },
  })
  let { activity } = await operatorActivity({
    read: (q) =>
      String(q).startsWith('.operator_request')
        ? [passed, broke]
        : String(q).startsWith('.operator_answer')
        ? [
          answer(passed.entity.eid),
          { ...answer(broke.entity.eid), failed: {} },
        ]
        : [],
    get: () => [],
  }, person)
  equal(activity.map((row) => [row.id, row.standing]), [[
    broke.entity.eid,
    'failed',
  ]])
})

test('activity_read returns the value a tool recorded on settled work', async () => {
  let eid = mint()
  let seen: string[] = []
  let tool = activitySource({
    address: () => new Map(),
    get: (_ids: string[], comps: string[]) => {
      seen = comps
      return Promise.resolve([
        {
          entity: { eid },
          result: { call: mint(), value: { sources: [['Spokeo', 'blocked']] } },
        },
      ])
    },
  } as never)
  let out = await tool.run({ id: eid }, {} as never)
  equal(seen.includes('result'), true)
  equal(String(out).includes('Spokeo'), true)
})
