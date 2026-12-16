import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { titledWatch, watchRecords } from './operator-watches.ts'
import { operatorActivity } from './operator-activity.ts'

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
    ...titledWatch('Updates to your next meeting'),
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
