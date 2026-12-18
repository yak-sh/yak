import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { link } from '@yaks/edge'
import { human } from '@yaks/id'
import { mailDoc } from '@yaks/mail/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { sessions, statusComputed } from '@yaks/session'
import { hear, pending } from '../session/listen.ts'
import { counting, filler } from '../session/testing.ts'
import { host } from './testing.ts'
import { reportOf } from '@yaks/session'
import { complete } from './completion.ts'

let vocab = loadVocab(
  [...host.docs, provenanceDoc, mailDoc],
  host.keywords,
)
let bare = (rows: Bundle[]) => {
  let storage = ram(vocab, { computed: statusComputed, number: true })
  storage.tx((tx) => tx.patch(rows))
  return graph({ vocab, storage, plugins: [sessions()] })
}

let entry = (eid: string, seq: number, comps: object): Bundle => ({
  entity: { eid },
  entry: { session: 'child', seq },
  ...comps,
})
let rows: Bundle[] = [
  { entity: { eid: 'parent' }, session: {} },
  {
    entity: { eid: 'spawn-call' },
    call: { to: 'spawn-tool', args: { task: 'work' } },
    entry: { session: 'parent', seq: 1 },
  },
  { entity: { eid: 'work' }, task: {}, doc: { title: 'The work' } },
  {
    entity: { eid: 'child' },
    session: { source: 'spawn-call' },
    process: { pid: 42 },
    exit: { code: 0 },
  },
  entry('request', 1, { using: {}, content: { body: 'do the work' } }),
  entry('report', 2, {
    output: {},
    content: { body: 'Fixed it; checks pass.' },
  }),
  entry('thinking', 3, {
    output: {},
    reasoning: {},
    content: { body: 'private' },
  }),
  entry('result', 4, {
    output: {},
    result: { call: 'tool' },
    content: { body: 'tool output' },
  }),
  entry('end', 5, { stop: {}, ask: { through: 'request' } }),
]
let finished = bare(rows)
let failure = bare(
  rows.map((b) => b.entity.eid == 'child' ? { ...b, exit: { code: 9 } } : b),
)
let asked = bare(
  rows.map((b) =>
    b.entity.eid == 'child' ? { ...b, exit: { code: 143 }, stop: {} } : b
  ),
)
let signalled = bare(
  rows.map((b) =>
    b.entity.eid == 'child'
      ? { ...b, exit: { code: 143 } }
      : b.entity.eid == 'end'
      ? {
        ...b,
        failed: { reason: 'Asked to stop' },
        content: {
          body: 'asked to stop, the provider was ended by SIGTERM (exit 143)',
        },
      }
      : b
  ),
)
let quiet = bare(
  rows.filter((b) => !['report', 'thinking', 'result'].includes(b.entity.eid)),
)
let live = bare(
  rows.map((b) => b.entity.eid == 'child' ? { ...b, exit: undefined } : b),
)
let waiting = bare([
  ...rows,
  { entity: { eid: 'work' }, claim: { session: 'child' } },
  { entity: { eid: 'dependency' }, task: {} },
  link('work', 'requires', 'dependency'),
])
// The same run parked on a sign-in only a person can give.
let asking = () =>
  bare([
    ...rows,
    { entity: { eid: 'work' }, claim: { session: 'child' } },
    {
      entity: { eid: 'dependency' },
      task: {},
      doc: { title: 'Sign in to the console' },
      filed: { assignee: 'jeff' },
    },
    { entity: { eid: 'jeff' }, person: {}, doc: { title: 'Jeff' } },
    link('work', 'requires', 'dependency'),
  ])
let continuing = bare([
  ...rows,
  entry('continuation', 6, { using: {}, content: { body: 'Next step' } }),
])
// Subagents the run started, as a provider's hooks record them: one still
// mid-call, one interrupted as the run ended, one that finished.
let kid = (eid: string, title: string, ...said: object[]): Bundle[] => [
  {
    entity: { eid },
    session: {},
    spawned: { parent: 'child' },
    doc: { title },
  },
  ...said.map((comps, i) => ({
    entity: { eid: `${eid}-${i}` },
    entry: { session: eid, seq: i + 1 },
    ...comps,
  })),
]
let orphaning = bare([
  ...rows,
  ...kid('busy', 'Build the app', { content: { body: 'build it' } }, {
    call: { to: 'Bash', args: {} },
  }),
  ...kid('cut', 'Wire texting', { content: { body: 'wire it' } }, {
    stop: {},
    content: { body: '[Request interrupted by user]' },
  }),
  ...kid('done', 'File the tasks', { content: { body: 'file them' } }, {
    output: {},
    content: { body: 'Filed.' },
  }),
])
let name = async (g: typeof finished, eid = 'child') =>
  human(g.vocab)((await g.get([eid], ['session']))[0])
let delivered = bare(rows)
await complete(delivered, 'child')
let heard: string[] = []
await hear(delivered, null, 'parent', (line) => heard.push(line))
let listening = bare(rows)
await complete(listening, 'child')

test('an ended run saves its spoken report after its claim is gone', async () => {
  await complete(finished, 'child')
  let [report] = await finished.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    `${await name(finished)} — exited 0\n\nFixed it; checks pass.`,
  )
  equal(report.knock, { target: 'parent', about: 'work', outcome: 'open' })
})

test('the spawning session hears its child report through the listener', async () => {
  let lines: string[] = []
  await hear(listening, null, 'parent', (line) => lines.push(line))
  equal(lines.length, 1)
  equal(lines[0].includes('Fixed it; checks pass.'), true)
})

test('replaying a completion preserves its report and delivery receipt', async () => {
  await complete(delivered, 'child')
  equal((await delivered.read('.comment.target=work')).length, 1)
  equal((await pending(delivered, 'parent')).length, 0)
  equal(heard.length, 1)
})

test('a run whose starter is over reports to the nearest session up its line', async () => {
  // A subagent of `root` started the run and has ended since.
  let handed = bare([
    ...rows.map((b) =>
      b.entity.eid == 'parent'
        ? { ...b, session: { ended: true }, spawned: { parent: 'root' } }
        : b
    ),
    { entity: { eid: 'root' }, session: {} },
  ])
  await complete(handed, 'child')
  let [report] = await handed.read('.comment.target=work&*')
  equal(report.knock, { target: 'root', about: 'work', outcome: 'open' })
  let lines: string[] = []
  await hear(handed, null, 'root', (line) => lines.push(line))
  equal(lines.map((line) => line.split(' ')[0]), ['knock'])
  equal(lines[0].endsWith('Fixed it; checks pass.'), true)
})

test('a standing operator hears the completion of a former operator’s child', async () => {
  let changed = bare([
    ...rows.filter((b) => b.entity.eid != 'parent'),
    {
      entity: { eid: 'parent' },
      session: { persona: 'project-agent', operator: true, ended: true },
    },
    { entity: { eid: 'child' }, spawned: { parent: 'parent' } },
    {
      entity: { eid: 'project' },
      project: {},
      helper: { persona: 'project-agent' },
    },
    { entity: { eid: 'project-agent' }, persona: { home: 'project' } },
    {
      entity: { eid: 'locus' },
      session: {
        persona: 'project-agent',
        operator: true,
        standing: 'operator',
      },
    },
  ])
  await complete(changed, 'child')
  let [report] = await changed.read('.comment.target=work&*')
  equal(report.knock, { target: 'locus', about: 'work', outcome: 'open' })
  let [heard] = await pending(changed, 'locus')
  equal(heard?.item.entity.eid, report.entity.eid)
  equal((await changed.get(['child'], ['spawned']))[0]?.spawned, {
    parent: 'parent',
  })
})

test('a failed run reports its exit and preserves the last account of its work', async () => {
  await complete(failure, 'child')
  let [report] = await failure.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    `${await name(failure)} — exited 9\n\nFixed it; checks pass.`,
  )
})

test('a failed run says why it ended before its last account', async () => {
  let why = 'the provider exited 1: API Error: 500 overloaded'
  let ended = bare([
    ...rows.map((b) =>
      b.entity.eid == 'child'
        ? { ...b, exit: { code: 1 } }
        : b.entity.eid == 'end'
        ? {
          ...b,
          failed: { reason: 'Provider exited 1' },
          content: { body: why },
        }
        : b
    ),
  ])
  await complete(ended, 'child')
  let [report] = await ended.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    `${await name(
      ended,
    )} — exited 1\n\nEnded: ${why}\n\nFixed it; checks pass.`,
  )
})

test('a run somebody asked to stop says so before its exit', async () => {
  await complete(asked, 'child')
  let [report] = await asked.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    `${await name(
      asked,
    )} — asked to stop, exited 143\n\nFixed it; checks pass.`,
  )
})

test('a run stopped outside the graph reports the stop before its exit', async () => {
  await complete(signalled, 'child')
  let [report] = await signalled.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    `${await name(signalled)} — asked to stop, exited 143\n\n` +
      'Ended: asked to stop, the provider was ended by SIGTERM (exit 143)\n\n' +
      'Fixed it; checks pass.',
  )
})

test('a run that ends while its subagents are live names each one cut off', async () => {
  await complete(orphaning, 'child')
  let [report] = await orphaning.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    [
      `${await name(orphaning)} — exited 0, 2 unfinished subagents`,
      'Its subagents stopped with it, their work unfinished:\n' +
      `- ${await name(orphaning, 'busy')} Build the app (running)\n` +
      `- ${await name(orphaning, 'cut')} Wire texting (stopped)`,
      'Fixed it; checks pass.',
    ].join('\n\n'),
  )
  equal(report.knock, { target: 'parent', about: 'work', outcome: 'open' })
})

test('a run with no spoken output still reports its ending', async () => {
  await complete(quiet, 'child')
  let [report] = await quiet.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    `${await name(quiet)} — exited 0`,
  )
})

for (
  let [name, g] of [['running', live], ['parked', waiting], [
    'continuing',
    continuing,
  ]] as const
) {
  test(`a ${name} run owes no completion`, async () => {
    await complete(g, 'child')
    equal((await g.read('.comment|.knock')).length, 0)
  })
}

test('a run parked on an ask for a person knocks its starter once', async () => {
  let g = asking()
  await complete(g, 'child')
  await complete(g, 'child')
  equal((await g.read('.comment')).length, 0)
  let knocks = await g.read('.knock&*')
  equal(knocks.map((b) => b.knock), [
    { target: 'parent', about: 'work', outcome: 'open' },
  ])
  let id = human(g.vocab)
  let [dep] = await g.get(['dependency'])
  let [work] = await g.get(['work'])
  equal(
    (knocks[0].doc as { body: string }).body,
    `${await name(g)} — parked on ${id(work)}, waiting on a person\n\n` +
      `- ${id(dep)} Sign in to the console (for Jeff)\n\n` +
      'Fixed it; checks pass.',
  )
  let lines: string[] = []
  await hear(g, null, 'parent', (line) => lines.push(line))
  equal(lines.length, 1)
})

test('a session brief takes precedence over imported spoken output', async () => {
  equal(
    await reportOf(finished, {
      entity: { eid: 'child' },
      brief: { text: 'My report' },
    }),
    'My report',
  )
})

// A run whose transcript holds a hundred more lines, and whose subagent's
// holds as many again.
let long = bare([
  ...rows,
  ...filler('child', 100, 6),
  ...kid('busy', 'Build the app'),
  ...filler('busy', 100),
])
test('an ended run with a long transcript reports from its newest lines, not all of them', async () => {
  let read = counting(long)
  await complete(long, 'child')
  equal(read() < 100, true, `read ${read()} rows`)
  let [report] = await long.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    [
      `${await name(long)} — exited 0, 1 unfinished subagent`,
      'Its subagents stopped with it, their work unfinished:\n' +
      `- ${await name(long, 'busy')} Build the app (running)`,
      'Fixed it; checks pass.',
    ].join('\n\n'),
  )
})

// An operator's session starts thousands of children over its life; a run's
// receipt names only those started since the request it answered.
let earlier = bare([
  ...rows.map((b) =>
    b.entity.eid == 'request'
      ? { ...b, created: { at: '2026-12-17T10:00:00.000Z' } }
      : b
  ),
  ...kid('old', 'An earlier run', { content: { body: 'long ago' } }, {
    call: { to: 'Bash', args: {} },
  }).map((b) =>
    b.entity.eid == 'old'
      ? { ...b, created: { at: '2026-12-01T10:00:00.000Z' } }
      : b
  ),
  ...kid('busy', 'Build the app', { content: { body: 'build it' } }, {
    call: { to: 'Bash', args: {} },
  }).map((b) =>
    b.entity.eid == 'busy'
      ? { ...b, created: { at: '2026-12-17T10:05:00.000Z' } }
      : b
  ),
])
test("a run names only the subagents it started, not an earlier run's", async () => {
  await complete(earlier, 'child')
  let [report] = await earlier.read('.comment.target=work&*')
  equal(
    (report.doc as { body: string }).body,
    [
      `${await name(earlier)} — exited 0, 1 unfinished subagent`,
      'Its subagents stopped with it, their work unfinished:\n' +
      `- ${await name(earlier, 'busy')} Build the app (running)`,
      'Fixed it; checks pass.',
    ].join('\n\n'),
  )
})
