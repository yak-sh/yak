import { type Bundle, type Comp, graph, identityEid } from '@yaks/graph'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { effectDoc, effects } from '@yaks/effects'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { notifyDoc } from '@yaks/notify/vocab'
import { processDoc } from '@yaks/process'
import { projectDoc } from '@yaks/project/vocab'
import { ram } from '@yaks/ram'
import { answer, currentStatus, running } from '@yaks/session'
import { sessionDoc, sessions, statusComputed } from '@yaks/session'
import { equal, match, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '../doc/vocab.ts'
import { healDoc } from '../heal/vocab.ts'
import { provenanceDoc } from '../provenance/vocab.ts'
import { taskDoc } from '../task/comp.ts'
import { recoverSettled } from './unfinished.ts'

let session = 'worker'
let task = 'work'
let spendTitle =
  "The spend tally adds only new requests, so it never holds the agents' server"
let latest = 'Resume from the policy trace. The policy write still needs a fix.'
let provider = identityEid('provider', ['scripted'])
let model = identityEid('model', ['scripted'])
let vocab = loadVocab([
  kernelDoc,
  docDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  notifyDoc,
  processDoc,
  projectDoc,
  effectDoc,
  healDoc,
  provenanceDoc,
  wakeDoc,
], [kernelKeywords, edgeKeywords])

let fixture = async (mode: string) => {
  let fx = effects(vocab, { owner: 'runner' })
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [kernel(), sessions(), fx],
  })
  let reports: string[] = []
  let asks = 0
  let writes: Bundle[] = [
    { entity: { eid: 'runner' }, process: {} },
    { entity: { eid: provider }, provider: { name: 'scripted' } },
    { entity: { eid: model }, model: { name: 'scripted' } },
    {
      entity: { eid: session },
      session: {
        id: session,
        ...mode.startsWith('comment') ? { source: 'question' } : {},
      },
      ...mode == 'outside' ? {} : { native: {} },
    },
    {
      entity: { eid: task },
      task: {},
      doc: { title: mode.endsWith('-wake') ? spendTitle : 'Policy trace' },
      claim: { session },
      ...mode.startsWith('snoozed')
        ? { snoozed: { until: '2099-01-01T00:00:00Z' } }
        : {},
      ...mode.startsWith('blocked')
        ? { blocked: { on: 'external approval' } }
        : {},
    },
    {
      entity: { eid: 'go' },
      entry: { session },
      content: { body: 'Fix the policy write' },
      using: { provider, model },
    },
  ]
  if (mode == 'hard-limit') {
    writes.push({
      entity: { eid: 'limit' },
      spend_alert: { session, dollars: 1, stop: true },
    })
  }
  if (mode.startsWith('comment')) {
    writes.push({
      entity: { eid: 'question' },
      comment: { target: task },
      doc: { body: 'What happened?' },
    })
  }
  if (mode == 'dependency') {
    writes.push({
      entity: { eid: 'dep' },
      task: {},
      blocked: { on: 'external approval' },
    }, link(task, 'requires', 'dep'))
  }
  if (mode == 'blocked-leaf') {
    writes.push({
      entity: { eid: 'root' },
      task: {},
      claim: { session },
      blocked: { on: 'the leaf' },
    }, link('root', 'requires', task))
  }
  if (mode.endsWith('-wake')) {
    writes.push({
      entity: { eid: 'wake' },
      wake: {
        target: mode == 'task-wake' ? task : session,
        ...mode == 'brief-wake'
          ? { brief: 'Check the live results in a fresh session.' }
          : { note: 'Check a day of live runs.' },
        ...mode == 'fired-wake' ? {} : { at: '2099-01-01T00:00:00Z' },
      },
    })
  }
  if (mode == 'delegated') {
    writes.push({
      entity: { eid: 'child' },
      session: { id: 'child' },
      native: {},
      spawned: { parent: session },
      dispatch: { state: 'active' },
    })
  }
  if (mode == 'heal' || mode == 'muted-heal') {
    writes.push(
      { entity: { eid: 'bug' }, doc: { title: 'Fixture bug' } },
      { entity: { eid: session }, fixer: { bug: 'bug' } },
      { entity: { eid: task }, filed: { project: 'project' } },
      {
        entity: { eid: 'project' },
        project: {},
        ...mode == 'muted-heal' ? { nofix: {} } : {},
      },
      link(task, 'about', 'bug'),
    )
  }
  await g.apply(writes, { trusted: true })
  let recoveryGraph = mode == 'stop-during-recovery'
    ? {
      ...g,
      apply: async (rows: Bundle[], opts: Parameters<typeof g.apply>[1]) => {
        if (rows.some((row) => row.system)) {
          await g.apply([{
            entity: { eid: 'limit-stop' },
            entry: { session },
            stop: { graceful: true },
          }], { trusted: true })
        }
        return g.apply(rows, opts)
      },
    }
    : g
  let runner = {
    holder: 'runner',
    tools: [],
    recoverSettled: recoverSettled(
      recoveryGraph,
      (error) => void reports.push(String(error)),
    ),
    model: async () => {
      asks++
      if (asks == 1 && mode == 'comment') {
        await g.apply([{
          entity: { eid: 'reply' },
          comment: { target: task },
          doc: { body: 'The policy trace is on the task.' },
          $actor: { via: session },
        }], { trusted: true })
      }
      let pickedUp = asks == 1 && mode.startsWith('comment-picked-up')
      if (pickedUp) {
        // Stamped before the call that follows it.
        await g.apply([{
          entity: { eid: 'pickup' },
          comment: { target: task },
          doc: { body: 'Picked up.' },
          $actor: { via: session },
        }], { trusted: true, now: '2026-01-01T00:00:00.000Z' })
      }
      if (asks == 2 && mode == 'comment-picked-up-answered') {
        await g.apply([{
          entity: { eid: 'reply' },
          comment: { target: task },
          doc: { body: 'The policy trace is on the task.' },
          $actor: { via: session },
        }], { trusted: true })
      }
      if (asks == 2 && (mode == 'complete' || mode == 'release')) {
        await g.apply(
          mode == 'complete'
            ? [{ entity: { eid: task }, completed: {} }]
            : [{ entity: { eid: task }, claim: null }, {
              entity: { eid: 'handoff' },
              comment: { target: task },
              doc: { body: latest },
            }],
          { trusted: true },
        )
      }
      if (
        asks == 4 && mode == 'resumed'
      ) {
        await g.apply([{ entity: { eid: task }, completed: {} }], {
          trusted: true,
        })
      }
      return {
        id: `reply-${asks}`,
        model: 'scripted',
        ...mode == 'hard-limit' ? { cost: 1 } : {},
        items: [
          { kind: 'assistant' as const, text: latest },
          ...pickedUp || asks == 2 && mode.startsWith('resumed') ||
              asks % 2 == 0 && mode == 'looping'
            ? [{
              kind: 'call' as const,
              id: `look-${asks}`,
              name: 'look',
              args: '{}',
            }]
            : [],
        ],
      }
    },
  }
  fx.handle({
    ...running(g, runner),
    // Force the runner to reach settlement before the asynchronous spend check.
    ...mode == 'hard-limit' ? { spend_check: () => {} } : {},
  })
  let rows = 0
  let entry = (rest: Omit<Bundle, 'entity'>): Bundle => ({
    entity: { eid: `row-${++rows}` },
    entry: { session },
    ...rest,
  })
  return {
    reports,
    held: async () => ((await g.get([task]))[0].claim as Comp)?.session,
    // A stretch of work written as rows, with no model turn: `calls` answered
    // calls and the reply after them, then recovery as the runner asks for it.
    pause: async (calls: number) => {
      let work = Array.from({ length: calls }, () => {
        let call = entry({ call: { to: toolEid('look'), args: {} } })
        return [
          call,
          entry({
            result: { call: call.entity.eid },
            content: { body: 'seen' },
          }),
        ]
      }).flat()
      await g.apply([
        ...work,
        entry({ content: { body: latest }, output: { source: 'go' } }),
      ], { trusted: true })
      return runner.recoverSettled(session)
    },
    run: async () => {
      await answer(g, session, runner)
      await fx.work(g)
      await fx.idle()
      equal(await g.read('.effect.error'), [])
      let [work] = await g.get([task])
      let [root] = await g.get(['root'])
      let comments = await g.read(
        '.comment.target=work&.entity.eid!=question&.fields=doc.body',
      )
      equal(
        await currentStatus(g, session),
        ['hard-limit', 'stop-during-recovery'].includes(mode)
          ? 'stopped'
          : 'settled',
      )
      return { work, root, comments, reports, asks }
    },
  }
}

for (
  let mode of [
    'complete',
    'release',
    'unfinished',
    'fired-wake',
    'brief-wake',
    'comment-unanswered',
    'muted-heal',
  ]
) {
  let f = await fixture(mode)
  test(`native work can ${mode} after one recovery turn`, async () => {
    let { work, comments, reports, asks } = await f.run()
    equal(asks, 2)
    equal(work.claim, undefined)
    equal(!!work.completed, mode == 'complete')
    equal(reports.length, ['complete', 'release'].includes(mode) ? 0 : 1)
    if (mode.endsWith('-wake')) {
      equal(reports, [
        `Error: Native session settled with unfinished claimed work: ${spendTitle}`,
      ])
    }
    if (mode != 'complete') {
      equal(comments.length, 1)
      match(
        String((comments[0].doc as Comp).body),
        /policy write still needs a fix/,
      )
    }
  })
}

// Asked once, the session works, then pauses again: it is asked once more.
for (let mode of ['resumed', 'resumed-unfinished']) {
  let f = await fixture(mode)
  test(`work since a reminder earns another when ${mode}`, async () => {
    let { work, reports, asks } = await f.run()
    equal(asks, 4)
    equal(!!work.completed, mode == 'resumed')
    equal(work.claim, undefined)
    equal(reports.length, mode == 'resumed' ? 0 : 1)
  })
}

// Seven stretches of work, a pause after each: more than the reminders a
// session gets for a call or two.
let long = await fixture('long')
let kept: unknown[] = []
for (let n = 0; n < 7; n++) {
  kept.push([await long.pause(10), await long.held(), long.reports.length])
}
test('long work keeps its claim through every pause', () => {
  equal(kept, Array(7).fill([true, session, 0]))
})

let spent = [await long.pause(9), await long.held(), long.reports.length]
test('past those reminders, a shorter stretch hands the work back', () => {
  equal(spent, [false, undefined, 1])
})

let looping = await fixture('looping')
test('a session whose calls never close its task is handed back', async () => {
  let { work, comments, reports, asks } = await looping.run()
  equal(asks, 11)
  equal(work.claim, undefined)
  equal(comments.length, 1)
  equal(reports.length, 1)
})

for (
  let mode of [
    'open-wake',
    'task-wake',
    'blocked-wake',
    'snoozed-wake',
    'dependency',
    'outside',
    'comment',
    'delegated',
    'heal',
  ]
) {
  let f = await fixture(mode)
  test(`a resting ${mode} session keeps its claim without recovery`, async () => {
    let { work, reports, asks } = await f.run()
    equal(reports, [])
    equal((work.claim as Comp).session, session)
    equal(asks, 1)
  })
}

for (let mode of ['blocked', 'blocked-leaf']) {
  let f = await fixture(mode)
  test(`a settled session releases ${mode} work without another turn`, async () => {
    let { work, root, comments, reports, asks } = await f.run()
    equal(asks, 1)
    equal(work.claim, undefined)
    equal((work.blocked as Comp).on, 'external approval')
    equal(comments.length, 1)
    equal(reports, [])
    if (mode == 'blocked-leaf') {
      equal((root?.claim as Comp | undefined)?.session, session)
    }
  })
}

let snoozed = await fixture('snoozed')
test('a settled session releases snoozed work without another turn or a bug', async () => {
  let { work, comments, reports, asks } = await snoozed.run()
  equal(asks, 1)
  equal(work.claim, undefined)
  equal((work.snoozed as Comp).until, '2099-01-01T00:00:00.000Z')
  equal(comments.length, 1)
  equal(reports, [])
})

for (let answered of [false, true]) {
  let f = await fixture(`comment-picked-up${answered ? '-answered' : ''}`)
  test(
    `a comment picked up, worked on and ${
      answered ? 'answered keeps its claim' : 'left unanswered is handed back'
    }`,
    async () => {
      let { work, reports, asks } = await f.run()
      equal(asks, answered ? 2 : 3)
      equal(!!work.claim, answered)
      equal(reports.length, answered ? 0 : 1)
    },
  )
}

let limited = await fixture('hard-limit')
test('a reply that reaches its hard limit does not start a recovery turn', async () => {
  let { work, reports, asks } = await limited.run()
  equal(asks, 1)
  equal(work.claim, undefined)
  equal(reports, [])
})

let stopped = await fixture('stop-during-recovery')
test('a stop arriving before a recovery reminder commits is not overtaken', async () => {
  let { work, reports, asks } = await stopped.run()
  equal(asks, 1)
  equal(work.claim, undefined)
  equal(reports, [])
})
