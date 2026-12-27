// Compaction reports count each native session's asks, summaries and drops,
// from the reduction and from the graph reader alike.

import { equal, test, throws } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools'
import { modelDoc } from '@yaks/model'
import { sessionDoc } from './comp.ts'
import { compactionOf, compactionRead } from './compaction.ts'
import { runs } from './tools.ts'

let at = '2026-12-06T23:00:00.000Z'
let started = (eid: string, time = at, transcript?: string): Bundle => ({
  entity: { eid },
  session: transcript ? { transcript } : { status: 'settled' },
  created: { at: time },
})
let seq = 0
let line = (session: string, parts: Record<string, unknown>): Bundle => ({
  entity: { eid: `${session}-${++seq}` },
  entry: { session, seq },
  ...parts,
})
let ask = (session: string, input?: number) =>
  line(session, {
    ask: {},
    ...input ? { usage: { input_tokens: input } } : {},
  })

let sessions = [
  started('a'),
  started('b', '2026-12-06T23:30:00.000Z'),
  started('imported', at, 't'),
  started('early', '2026-12-06T20:00:00.000Z'),
]
let lines = [
  ask('a', 40_000),
  ask('a', 90_000),
  line('a', { call: { name: 'drop', id: 'c1' } }),
  line('a', { call: { name: 'Bash', id: 'c0' }, droppable: {} }),
  line('a', { result: { call: `a-${seq}` }, droppable: {}, archived: {} }),
  ask('b'),
  ask('b', 300_000),
  line('b', { checkpoint: { seq: 1 } }),
  line('b', { checkpoint: { seq: 2 } }),
  ask('imported', 900_000),
  ask('early', 1_000),
]

let row = (session: string, o: Record<string, unknown>) => ({
  session,
  asks: 0,
  peak_context_tokens: null,
  summaries: 0,
  drop_calls: 0,
  droppable: 0,
  archived: 0,
  ...o,
})

test('compaction counts each native session and leaves out imported ones', () => {
  let r = compactionOf(sessions, lines, { from: at })
  equal(r.sessions.map(({ at: _, ...s }) => s), [
    row('early', { asks: 1, peak_context_tokens: 1_000 }),
    row('a', {
      asks: 2,
      peak_context_tokens: 90_000,
      drop_calls: 1,
      droppable: 2,
      archived: 1,
    }),
    row('b', { asks: 2, peak_context_tokens: 300_000, summaries: 2 }),
  ])
  equal(r.total, {
    sessions: 3,
    asks: 5,
    summaries: 2,
    summarized_sessions: 1,
    drop_calls: 1,
    dropping_sessions: 1,
    droppable: 2,
    archived: 1,
    peak_context_tokens: 300_000,
    median_peak_context_tokens: 90_000,
  })
  throws(() => compactionOf([], [], { from: at, until: at }))
})

test('compaction reader picks sessions by start and returns what the command does', async () => {
  let vocab = loadVocab([sessionDoc, toolsDoc, modelDoc, {
    $defs: {
      created: {
        component: true,
        type: 'object',
        properties: { at: { type: 'string', format: 'date-time' } },
      },
      archived: { component: true, type: 'object' },
    },
  }])
  let g = graph({ storage: ram(vocab), vocab })
  // An imported transcript is left out by the reduction above; here it
  // would need a transcript row to name.
  let native = sessions.filter((s) => s.entity.eid != 'imported')
  await g.apply([
    ...native,
    ...lines.filter((b) => !b.entity.eid.startsWith('imported')),
  ])
  let opts = { from: at, until: '2026-12-07T00:00:00Z' }
  let report = await compactionRead(g, opts)
  equal(
    report,
    compactionOf(native.filter((s) => s.entity.eid != 'early'), lines, opts),
  )
  equal(report.total.sessions, 2)
  let [answer] = await runs({ vocab }).session_compaction!({
    entity: { eid: 'command' },
    call: { args: opts },
  }, g)
  equal((answer.output as Record<string, unknown>).value, report)
})
