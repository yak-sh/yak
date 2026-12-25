import { statements } from '@yaks/sqlite'
// The status rule over bundles, and the same rule as SQL through a real SQLite
// store: every shape a transcript can be in answers the same word both ways.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { graph, identityEid } from '@yaks/graph'
import { col, eq, indexName, render, select, table, val } from '@yaks/sql'
import { and as all, eq as qeq, fields, line, list, whole } from '@yaks/query'
import { sqlitePath } from '../sqlite/sqlitepath.ts'
import { Database } from '@yaks/sqlite/testing'
import { driver } from '../sqlite/ffi/driver.ts'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { storage as held } from '@yaks/durable-object'
import { mem } from '../sqlite/testing.ts'
import { durable } from '../durable-object/testing.ts'
import { effectDoc } from '@yaks/effects'
import { archetypeDoc } from '@yaks/archetype/vocab'
import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { fileDoc } from '@yaks/file/vocab'
import { fileOf } from '@yaks/file'
import { toolsDoc } from '@yaks/tools/vocab'
import { toolEid } from '@yaks/tools'
import { processDoc } from '@yaks/process/vocab'
import { sessionDoc } from './comp.ts'
import { subagent } from './readers.ts'
import { imported } from './tail.ts'
import { entryStatus } from './reach.ts'
import {
  kindOf,
  modelReady,
  openCalls,
  sendingBefore,
  sessionDerived,
  statusOf,
  type TranscriptStatus,
  usingBefore,
} from './status.ts'

let vocab = loadVocab(
  [sessionDoc, toolsDoc, modelDoc, fileDoc, kernelDoc, effectDoc, processDoc],
  [kernelKeywords],
)
let M = identityEid('model', ['fake'])
let T = toolEid('echo')

let S = 'sess'
let child = fileOf('disk', 'child.jsonl')
let entry = (n: number, kind: Record<string, unknown>): Bundle => ({
  entity: { eid: `e${n}` },
  entry: { session: S, seq: n },
  ...kind,
})
let input = (n: number) => entry(n, { content: { body: 'hi' } })
// What the session bus delivers (./bus.ts `give`).
let news = (n: number) =>
  entry(n, {
    content: { body: 'T-1 completed' },
    attention: {},
    intake: { item: 'k' },
  })
// The input that asks the runner: prose with the model it wants.
let request = (n: number) =>
  entry(n, { content: { body: 'hi' }, using: { model: M } })
let said = (n: number, source: string) =>
  entry(n, { content: { body: 'done' }, output: { source } })

let asked = (n: number, through: string, more: Record<string, unknown> = {}) =>
  entry(n, { ask: { to: M, through }, attempt: { by: null }, ...more })

// Each line a harness wrote, as the importer reads it in: it wears its line.
let read = (b: Bundle): Bundle => ({
  ...b,
  lines: { file: child, start: (b.entry as Comp).seq },
})
let subagentRun = [
  input(1),
  entry(2, { ask: { to: M } }),
  entry(3, { call: { to: T, id: 'c1', source: 'e2' } }),
  entry(4, { result: { call: 'e3' }, content: { body: 'echo' } }),
  entry(5, { ask: { to: M } }),
  said(6, 'e5'),
  entry(7, {}),
].map(read)

let asyncTurn = () => [
  request(1),
  entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
  entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
  entry(4, {
    tool_progress: { call: 'e3' },
    content: { body: 'working' },
    output: { source: 'e3' },
  }),
]
let asyncReply = () => [
  ...asyncTurn(),
  entry(5, { ask: { to: M, through: 'e4' }, attempt: { by: null } }),
  said(6, 'e5'),
]

// Every shape, as the entries that make it.
let shapes: [string, Bundle[], TranscriptStatus][] = [
  ['askless interrupted unanswered call beside output', [
    input(1),
    entry(2, { call: { to: T }, interrupted: {} }),
    said(3, S),
  ], 'running'],
  ['askless unresolved progress beside output', [
    input(1),
    entry(2, { call: { to: T }, tool_async: {} }),
    entry(3, { tool_progress: { call: 'e2' } }),
    said(4, S),
  ], 'pending'],

  [
    'the current reply progress permits a model continuation',
    asyncTurn(),
    'pending',
  ],
  ['prose beside current progress still permits continuation', [
    ...asyncTurn(),
    said(5, 'e2'),
  ], 'pending'],
  [
    'assistant final while a progressed older call is pending',
    asyncReply(),
    'running',
  ],
  [
    'an empty completed ask still waits for an older final',
    asyncReply().slice(0, -1),
    'running',
  ],
  ['a result that ends the turn asks nothing more', [
    request(1),
    asked(2, 'e1'),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' } }),
    entry(4, { result: { call: 'e3' }, ends_turn: {} }),
  ], 'settled'],
  ['a background result that ends the turn asks nothing more', [
    ...asyncTurn(),
    entry(5, { result: { call: 'e3' }, ends_turn: {} }),
  ], 'settled'],
  ['another call still runs after a result that ends the turn', [
    request(1),
    asked(2, 'e1'),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    entry(4, { call: { to: T, id: 'c2', source: 'e2' }, tool_async: {} }),
    entry(5, { result: { call: 'e3' }, ends_turn: {} }),
  ], 'running'],
  ['a result landing after the turn ended asks nothing', [
    request(1),
    asked(2, 'e1'),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    entry(4, { call: { to: T, id: 'c2', source: 'e2' }, tool_async: {} }),
    entry(5, { result: { call: 'e3' }, ends_turn: {} }),
    entry(6, { result: { call: 'e4' } }),
  ], 'settled'],
  ['input after a result that ends the turn starts the next', [
    ...asyncTurn(),
    entry(5, { result: { call: 'e3' }, ends_turn: {} }),
    input(6),
  ], 'pending'],
  ['input unread when a result ends the turn is still answered', [
    ...asyncTurn(),
    input(5),
    entry(6, { result: { call: 'e3' }, ends_turn: {} }),
  ], 'pending'],
  ['a result that ended an earlier turn does not end the next', [
    ...asyncTurn(),
    entry(5, { result: { call: 'e3' }, ends_turn: {} }),
    input(6),
    asked(7, 'e6', { attempt: { by: null } }),
    entry(8, { call: { to: T, id: 'c2', source: 'e7' }, tool_async: {} }),
    entry(9, { result: { call: 'e8' } }),
  ], 'pending'],
  ['a final for an older progressed call wakes the model', [
    ...asyncReply(),
    entry(7, { result: { call: 'e3' }, content: { body: 'finished' } }),
  ], 'pending'],
  ['final received during an ask is not acknowledged by its later output', [
    ...asyncReply().slice(0, -1),
    entry(6, { result: { call: 'e3' }, content: { body: 'finished' } }),
    said(7, 'e5'),
  ], 'pending'],
  ['new input while an older progressed call waits', [
    ...asyncReply(),
    input(7),
  ], 'pending'],
  ['progress does not interrupt a request in flight', [
    ...asyncReply().slice(0, -1),
    entry(5, { ask: { to: M, through: 'e4' }, attempt: { by: S } }),
  ], 'running'],
  ['a final after stop cannot resume async work', [
    ...asyncReply(),
    entry(7, { stop: {} }),
    entry(8, { result: { call: 'e3' }, content: { body: 'finished' } }),
  ], 'stopped'],
  ['all async finals consumed by the latest ask settles', [
    ...asyncReply(),
    entry(7, { result: { call: 'e3' }, content: { body: 'finished' } }),
    entry(8, { ask: { to: M, through: 'e7' }, attempt: { by: null } }),
    said(9, 'e8'),
  ], 'settled'],
  ['one finished async call wakes the model while another stays pending', [
    ...asyncReply(),
    entry(7, { call: { to: T, id: 'c2', source: 'e5' }, tool_async: {} }),
    entry(8, {
      tool_progress: { call: 'e7' },
      content: { body: 'working too' },
    }),
    entry(9, { ask: { to: M, through: 'e8' }, attempt: { by: null } }),
    said(10, 'e9'),
    entry(11, { result: { call: 'e3' }, content: { body: 'first finished' } }),
  ], 'pending'],
  ['consuming one final still waits for the other pending final', [
    ...asyncReply(),
    entry(7, { call: { to: T, id: 'c2', source: 'e5' }, tool_async: {} }),
    entry(8, {
      tool_progress: { call: 'e7' },
      content: { body: 'working too' },
    }),
    entry(9, { result: { call: 'e3' }, content: { body: 'first finished' } }),
    entry(10, { ask: { to: M, through: 'e9' }, attempt: { by: null } }),
    said(11, 'e10'),
  ], 'running'],
  ['a final during an ask is still unseen by its reply', [
    ...asyncTurn(),
    entry(5, { ask: { to: M, through: 'e4' }, attempt: { by: null } }),
    entry(6, { result: { call: 'e3' }, content: { body: 'final' } }),
    said(7, 'e5'),
  ], 'pending'],
  ['a recovered final before the ask record is still unseen', [
    ...asyncTurn(),
    entry(5, { result: { call: 'e3' }, content: { body: 'final' } }),
    entry(6, { ask: { to: M, through: 'e4' }, attempt: { by: null } }),
    said(7, 'e6'),
  ], 'pending'],
  ['unseen progress alone does not ask the model again', [
    ...asyncTurn(),
    entry(5, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    said(6, 'e5'),
  ], 'running'],
  ['late progress for an older reply does not repeat its continuation', [
    ...asyncReply(),
    entry(7, {
      tool_progress: { call: 'e3' },
      content: { body: 'still working' },
    }),
  ], 'running'],
  ['a refusal riding on its result owes the model a turn', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' } }),
    entry(4, {
      result: { call: 'e3' },
      refusal: { code: 'tool' },
      content: { body: 'no such tool' },
    }),
  ], 'pending'],
  ['a background call alone waits for its result', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
  ], 'running'],
  ['an input does not wait for a running call', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    input(4),
  ], 'pending'],
  ['a result waits for its reply’s other running call', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    entry(4, { call: { to: T, id: 'c2', source: 'e2' }, tool_async: {} }),
    entry(5, { result: { call: 'e3' }, content: { body: 'one' } }),
  ], 'running'],
  ['a result and a Pending answer their reply together', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    entry(4, { call: { to: T, id: 'c2', source: 'e2' }, tool_async: {} }),
    entry(5, { result: { call: 'e3' }, content: { body: 'one' } }),
    entry(6, { tool_progress: { call: 'e4' }, content: { body: 'Pending' } }),
  ], 'pending'],
  ['a reply waits for an older background call', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    entry(4, { ask: { to: M, through: 'e3' }, attempt: { by: null } }),
    said(5, 'e4'),
  ], 'running'],
  ['the final of an older background call wakes the model', [
    request(1),
    entry(2, { ask: { to: M, through: 'e1' }, attempt: { by: null } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' }, tool_async: {} }),
    entry(4, { ask: { to: M, through: 'e3' }, attempt: { by: null } }),
    said(5, 'e4'),
    entry(6, { result: { call: 'e3' }, content: { body: 'finished' } }),
  ], 'pending'],
  ['an unanswered synchronous call still blocks beside async progress', [
    ...asyncTurn(),
    entry(5, { call: { to: T, id: 'c2', source: 'e2' } }),
  ], 'running'],

  ...[
    '[Request interrupted by user]',
    '[Request interrupted by user for tool use]',
  ].flatMap((body): [string, Bundle[], TranscriptStatus][] => {
    let history = [
      input(1),
      entry(2, { call: { to: T, id: 'c1' } }),
      entry(3, { result: { call: 'e2' }, content: { body: 'done' } }),
    ]
    let cancelled = entry(4, {
      content: { body },
      notice: {},
      lines: { file: child, start: 4 },
    })
    let decoded = imported(
      subagent({
        type: 'user',
        isSidechain: true,
        message: { content: body },
      }),
      { session: S, file: child, path: 'child.jsonl', line: 4 },
    )[0]
    return [
      [
        `imported cancellation stops: ${body}`,
        [...history, { ...decoded, entry: { session: S, seq: 4 } }],
        'stopped',
      ],
      [
        `historical cancellation stops: ${body}`,
        [...history, cancelled],
        'stopped',
      ],
      [`late reply does not hide cancellation: ${body}`, [
        ...history,
        cancelled,
        said(5, S),
        entry(6, { notice: {}, content: { body: 'context' } }),
      ], 'stopped'],
      [`fresh input resumes cancellation: ${body}`, [
        ...history,
        cancelled,
        input(5),
      ], 'running'],
      [`cancellation used as an ask boundary still stops: ${body}`, [
        ...history,
        cancelled,
        entry(5, { ask: { through: 'e4' }, attempt: {} }),
        said(6, 'e5'),
      ], 'stopped'],
      [`human cancellation text is input: ${body}`, [
        ...history,
        entry(4, { content: { body } }),
      ], 'running'],
    ]
  }),
  ['a deliberate refusal is terminal without an ask', [
    request(1),
    entry(2, { refusal: { code: 'no_model' }, content: { body: 'no model' } }),
  ], 'failed'],
  ['a deliberate refusal after a completed ask is terminal', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    entry(3, {
      refusal: { code: 'http_400' },
      output: { source: 'e2' },
      content: { body: 'no' },
    }),
  ], 'failed'],
  ['new input during a deliberately refused ask still needs an answer', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    input(3),
    entry(4, {
      refusal: { code: 'http_400' },
      output: { source: 'e2' },
      content: { body: 'no' },
    }),
  ], 'pending'],
  ['an unassociated compaction refusal is terminal after fresh input', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    said(3, 'e2'),
    input(4),
    entry(5, {
      refusal: { code: 'compaction' },
      content: { body: 'empty summary' },
    }),
  ], 'failed'],
  ['a refusal only follows the ask its output names', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    input(3),
    entry(4, { ask: { through: 'e3' }, attempt: {} }),
    entry(5, { refusal: { code: 'http_400' }, output: { source: 'e2' } }),
  ], 'pending'],
  ['new input after a deliberate refusal allows recovery', [
    request(1),
    entry(2, { refusal: { code: 'no_model' }, content: { body: 'no model' } }),
    input(3),
  ], 'pending'],
  ['refusal prose does not count as fresh input after an ask', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    entry(3, {
      refusal: { code: 'http_400' },
      output: { source: 'e2' },
      content: { body: 'no' },
    }),
    said(4, 'e2'),
  ], 'settled'],
  ['a failure the provider may yet answer is pending: the pool asks again', [
    request(1),
    entry(2, {
      ask: { through: 'e1' },
      attempt: {},
      interrupted: { code: 'transport' },
      provisional: { note: 'Retry owed' },
    }),
    entry(3, {
      notice: {},
      output: { source: 'e2' },
      content: { body: 'responses: failed — unknown' },
    }),
  ], 'pending'],
  ['orphan historical interruption stays failed until fresh input', [
    request(1),
    entry(2, {
      interrupted: { code: 'transport' },
      failed: { reason: 'No recorded request' },
      content: { body: 'cut' },
    }),
  ], 'failed'],
  ['fresh input resumes orphan historical interruption', [
    request(1),
    entry(2, {
      interrupted: { code: 'transport' },
      failed: { reason: 'No recorded request' },
      content: { body: 'cut' },
    }),
    input(3),
  ], 'pending'],
  ['three generic interruptions exhaust retries', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
    entry(3, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
    entry(4, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
  ], 'failed'],
  ['three pooled interruptions are still owed', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
    entry(3, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
    entry(4, {
      ask: { through: 'e1' },
      attempt: {},
      interrupted: {},
      provisional: { note: 'Retry owed' },
    }),
  ], 'pending'],
  ['fresh input resumes a terminal interruption', [
    request(1),
    entry(2, {
      ask: { through: 'e1' },
      attempt: {},
      interrupted: {},
      failed: { reason: 'No retry' },
    }),
    input(3),
  ], 'pending'],
  ['a completed response resets the interruption bound', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
    entry(3, { ask: { through: 'e1' }, attempt: {} }),
    entry(4, { ask: { through: 'e1' }, attempt: {}, interrupted: {} }),
  ], 'pending'],
  ['interrupted response is failed until new input', [
    input(1),
    entry(2, {
      ask: { through: 'e1' },
      attempt: {},
      interrupted: { code: 'transport' },
      failed: { reason: 'No retry' },
    }),
    said(3, 'e2'),
    entry(4, {
      notice: {},
      content: { body: 'Response interrupted.' },
    }),
  ], 'failed'],
  ['input during interrupted response remains pending', [
    input(1),
    entry(2, {
      ask: { through: 'e1' },
      attempt: {},
      interrupted: { code: 'transport' },
      failed: { reason: 'No retry' },
    }),
    input(3),
    said(4, 'e2'),
    entry(5, {
      notice: {},
      content: { body: 'Response interrupted.' },
    }),
  ], 'pending'],

  ...(['400', '429'] as const).flatMap(
    (code): [string, Bundle[], TranscriptStatus][] => {
      let rejected = [
        input(1),
        entry(2, { ask: { through: 'e1' }, attempt: {} }),
        entry(3, {
          refusal: { code: `http_${code}` },
          output: { source: 'e2' },
          content: { body: `Response interrupted: ModelError: ${code}` },
        }),
      ]
      return [
        [`provider ${code} rejection is failed`, rejected, 'failed'],
        [
          `new input after ${code} allows recovery`,
          [...rejected, input(4)],
          'pending',
        ],
        [`successful response after ${code} clears failure`, [
          ...rejected,
          input(4),
          entry(5, { ask: { through: 'e4' }, attempt: {} }),
          said(6, 'e5'),
        ], 'settled'],
      ]
    },
  ),

  ['input arriving during ask remains pending after response', [
    input(1),
    entry(2, { ask: { to: M, through: 'e1' } }),
    input(3),
    said(4, 'e2'),
  ], 'pending'],
  ['subsequent ask acknowledges new input', [
    input(1),
    entry(2, { ask: { to: M, through: 'e1' } }),
    input(3),
    said(4, 'e2'),
    entry(5, { ask: { to: M, through: 'e4' } }),
    said(6, 'e5'),
  ], 'settled'],
  ['input after an open call does not start another ask', [
    request(1),
    entry(2, { ask: { through: 'e1' } }),
    entry(3, { call: { to: T, source: 'e2' } }),
    input(4),
  ], 'running'],
  ['answered progress still supplies readiness metadata without a request', [
    entry(1, { call: { to: T }, execution: {}, tool_async: {} }),
    entry(2, { tool_progress: { call: 'e1' } }),
    entry(3, { result: { call: 'e1' } }),
    said(4, 'e3'),
  ], 'pending'],
  ['an interrupted call still owes its result', [
    request(1),
    entry(2, { ask: { through: 'e1' } }),
    entry(3, { call: { to: T, source: 'e2' }, execution: {}, interrupted: {} }),
    said(4, 'e2'),
  ], 'running'],
  ['a refusal remains terminal beside a held open call', [
    request(1),
    entry(2, { ask: { through: 'e1' } }),
    entry(3, { call: { to: T, source: 'e2' }, execution: { by: S } }),
    entry(4, { refusal: {}, output: { source: 'e2' } }),
  ], 'failed'],
  ['a completed old turn cannot keep the next turn running', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    entry(3, { call: { to: T, source: 'e2' }, interrupted: {} }),
    input(4),
    entry(5, { result: { call: 'e3' }, content: { body: 'cut' } }),
    entry(6, { ask: { through: 'e5' }, attempt: {} }),
    said(7, 'e6'),
  ], 'settled'],
  ['an askless call remains open after prose', [
    input(1),
    entry(2, { call: { to: T } }),
    said(3, S),
  ], 'running'],
  ['an askless request remains in flight after prose', [
    input(1),
    entry(2, { attempt: { by: S } }),
    said(3, S),
  ], 'running'],
  ['with no ask, a call before the newest input is not open', [
    input(1),
    entry(2, { call: { to: T } }),
    input(3),
    said(4, S),
  ], 'settled'],
  ['with no ask, a model chosen before the newest turn still owes it', [
    request(1),
    said(2, S),
    input(3),
  ], 'pending'],
  ['with no ask, a refusal naming older words leaves their call behind', [
    input(1),
    entry(2, { call: { to: T }, execution: {} }),
    input(3),
    entry(4, { refusal: {}, output: { source: 'e1' } }),
  ], 'failed'],
  ['nothing', [], 'empty'],
  ['a request', [request(1)], 'pending'],
  // Nothing here asked the runner: a harness runs it, and its hooks record
  // what was typed and what came back. The answer is the harness's to give.
  ['an input nobody here answers', [input(1)], 'running'],
  ['news delivered to a harness transcript waits', [
    input(1),
    said(2, S),
    news(3),
  ], 'settled'],
  ['a harness turn asked after news', [
    input(1),
    said(2, S),
    news(3),
    input(4),
  ], 'running'],
  ['news leaves a harness call open', [
    ...subagentRun.slice(0, 3),
    news(4),
  ], 'running'],
  // A summary is asked in a conversation of passive lines (./compact_ask.ts).
  ['news delivered to a passive exchange waits', [
    entry(1, { content: { body: 'hi' }, notice: {} }),
    entry(2, {
      ask: { to: M, through: 'e1' },
      attempt: { by: null },
      using: { model: M },
      notice: {},
    }),
    said(3, 'e2'),
    news(4),
    news(5),
  ], 'settled'],
  ['news to a transcript the runner answers is owed', [
    request(1),
    asked(2, 'e1'),
    said(3, 'e2'),
    news(4),
  ], 'pending'],
  ['news beside a finished background call still wakes the model', [
    entry(1, { call: { to: T }, tool_async: {} }),
    entry(2, { result: { call: 'e1' } }),
    news(3),
  ], 'pending'],
  ['a harness turn answered', [input(1), said(2, S)], 'settled'],
  ['a harness turn asked again', [input(1), said(2, S), input(3)], 'running'],
  // A Claude Code subagent, read line by line from its file: its asks are its
  // harness's, so it runs while it writes, and rests on its last prose.
  ...([
    'running',
    'running',
    'running',
    'running',
    'running',
    'settled',
    'running',
  ] as const).map((want, i): [string, Bundle[], TranscriptStatus] => [
    `a subagent read through line ${i + 1}`,
    subagentRun.slice(0, i + 1),
    want,
  ]),
  [
    'an ask open',
    [input(1), entry(2, { ask: { to: M }, attempt: { by: S } })],
    'running',
  ],
  ['a tool call open', [
    input(1),
    entry(2, { ask: { to: M } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' } }),
  ], 'running'],
  ['a result', [
    input(1),
    entry(2, { ask: { to: M } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' } }),
    entry(4, { result: { call: 'e3' }, content: { body: 'echo' } }),
  ], 'pending'],
  ['a result carrying its output source still needs a model turn', [
    request(1),
    entry(2, { ask: { to: M } }),
    entry(3, { call: { to: T, id: 'c1', source: 'e2' } }),
    entry(4, {
      result: { call: 'e3' },
      content: { body: 'echo' },
      output: { source: 'e3' },
    }),
  ], 'pending'],
  [
    'an output',
    [input(1), entry(2, { ask: { to: M } }), said(3, 'e2')],
    'settled',
  ],
  // The model said something and then asked for a tool: the prose is the
  // newest entry, and the run is not over (T-35230).
  ['prose beside an open call', [
    input(1),
    entry(2, { ask: { to: M } }),
    said(3, 'e2'),
    entry(4, { call: { to: T, id: 'c1', source: 'e2' } }),
  ], 'running'],
  ['prose beside an answered call', [
    input(1),
    entry(2, { ask: { to: M } }),
    said(3, 'e2'),
    entry(4, { call: { to: T, id: 'c1', source: 'e2' } }),
    entry(5, { result: { call: 'e4' }, content: { body: 'echo' } }),
  ], 'pending'],
  ['a stop', [input(1), entry(2, { stop: {} })], 'stopped'],
  ['a late reply cannot resume a stopped ask', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    entry(3, { stop: {} }),
    said(4, 'e2'),
  ], 'stopped'],
  ['a late tool result cannot resume a stopped turn', [
    request(1),
    entry(2, { ask: { through: 'e1' }, attempt: {} }),
    entry(3, { call: { to: T, source: 'e2' } }),
    entry(4, { stop: {} }),
    entry(5, { result: { call: 'e3' }, content: { body: 'done' } }),
  ], 'stopped'],
  ['a stop during preparation survives the admitted ask', [
    request(1),
    entry(2, { stop: {} }),
    entry(3, { ask: { through: 'e1' }, attempt: {} }),
    said(4, 'e3'),
  ], 'stopped'],
  ['a stop survives an ask without an input reference', [
    request(1),
    entry(2, { stop: {} }),
    entry(3, { ask: {}, attempt: {} }),
    said(4, 'e3'),
  ], 'stopped'],
  ['a stop used as an ask boundary still stops the transcript', [
    request(1),
    entry(2, { stop: {} }),
    entry(3, { ask: { through: 'e2' }, attempt: {} }),
    said(4, 'e3'),
  ], 'stopped'],
  ['fresh input resumes a stopped transcript', [
    request(1),
    entry(2, { stop: {} }),
    input(3),
  ], 'pending'],
  ['an exception', [input(1), entry(2, { exception: {} })], 'failed'],
  ['an abandoned call can recover after an exception', [
    input(1),
    entry(2, { ask: { to: M } }),
    entry(3, {
      call: { to: T, id: 'c1', source: 'e2' },
      execution: {},
    }),
    entry(4, { exception: {} }),
  ], 'running'],
  ['an exception on a held call remains failed', [
    input(1),
    entry(2, { ask: { to: M } }),
    entry(3, {
      call: { to: T, id: 'c1', source: 'e2' },
      execution: { by: S },
    }),
    entry(4, { exception: {} }),
  ], 'failed'],
  ['a request refused at its limit', [
    request(1),
    entry(2, { refusal: { code: 'limit' } }),
  ], 'failed'],
  ['new input after a limit', [
    request(1),
    entry(2, { refusal: { code: 'limit' } }),
    input(3),
  ], 'pending'],
]

// The selector proves most transcripts at rest from their last few entries and
// leaves the rest to the rule: the two have to agree on both sides of that line,
// including when what decides lies further down than it walks.
let prose = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => said(from + i, 'e2'))
let quiet: [string, Bundle[]][] = [
  ['prose in a transcript that asked nothing', [input(1), said(2, S)]],
  ['prose far above an ask', [request(1), asked(2, 'e1'), ...prose(3, 200)]],
  ['prose far above an input, no ask', [input(1), ...prose(2, 200)]],
  ['prose far above an open background call', [
    entry(1, { call: { to: T }, tool_async: {} }),
    ...prose(2, 200),
  ]],
  ['an open background call below a finished ask', [
    request(1),
    entry(2, { call: { to: T }, tool_async: {} }),
    asked(3, 'e2'),
    said(4, 'e3'),
  ]],
  ['an input above the ask', [
    request(1),
    asked(2, 'e1'),
    input(3),
    said(4, 'e2'),
  ]],
  ['an input between what the ask read and the ask', [
    request(1),
    input(2),
    asked(3, 'e1'),
    said(4, 'e3'),
  ]],
  ['a result between what the ask read and the ask', [
    request(1),
    entry(2, { call: { to: T } }),
    entry(3, { result: { call: 'e2' }, content: { body: 'ok' } }),
    asked(4, 'e2'),
    said(5, 'e4'),
  ]],
  ['a refusal naming no request after an input', [
    request(1),
    asked(2, 'e1'),
    said(3, 'e2'),
    input(4),
    entry(5, { refusal: { code: 'limit' }, content: { body: 'no' } }),
  ]],
  ['a turn given up on', [
    request(1),
    asked(2, 'e1', { interrupted: {}, failed: {} }),
  ]],
  ['an ask running above prose', [
    request(1),
    asked(2, 'e1', { attempt: { by: M } }),
    said(3, 'e2'),
  ]],
]
for (let [name, entries] of quiet) {
  shapes.push([`at rest or not: ${name}`, entries, statusOf(entries)])
}

// Output is not exclusive: a reply can carry work or a control mark too.
for (let [name, entries] of shapes.slice()) {
  if (
    !entries.some((b) =>
      ['call', 'result', 'tool_progress', 'ask', 'stop', 'refusal', 'using']
        .some((c) => b[c])
    )
  ) continue
  let marked = entries.map((b) => ({
    ...b,
    output: b.output ?? { source: S },
  }))
  shapes.push([`output beside marks: ${name}`, marked, statusOf(marked)])
}

for (let [name, entries, want] of shapes) {
  let reversed = entries.toReversed()
  test(`statusOf reads the newest entry: ${name}`, () => {
    assertEquals(statusOf(reversed), want, name)
  })
}

// A whole tool-using turn, read as it lands. The runner appends an ask with
// everything the model said and asked for in one batch, so the prefixes below
// are the states a reader can actually see: running while the tool is owed an
// answer, and settled only at the last output, which asked for nothing.
test('a turn that uses a tool is running until its last output', () => {
  let turn = [
    request(1),
    entry(2, { ask: { to: M } }),
    said(3, 'e2'), // the model's prose, before its call
    entry(4, { call: { to: T, id: 'c1', source: 'e2' } }),
    entry(5, { result: { call: 'e4' }, content: { body: 'echo' } }),
    entry(6, { ask: { to: M } }),
    said(7, 'e6'),
  ]
  let want: TranscriptStatus[] = ['pending', 'running', 'pending', 'settled']
  for (let [i, upto] of [1, 4, 5, 7].entries()) {
    assertEquals(statusOf(turn.slice(0, upto)), want[i], `through ${upto}`)
  }
})

test('kindOf: prose alone is an input, prose with an output is one', () => {
  assertEquals(kindOf(input(1)), 'input')
  assertEquals(kindOf(said(2, 'e1')), 'output')
  assertEquals(
    kindOf(entry(3, { result: { call: 'e2' }, content: { body: 'x' } })),
    'result',
  )
  assertEquals(
    kindOf(entry(4, { refusal: { code: 'x' }, content: { body: 'x' } })),
    'refusal',
  )
  assertEquals(
    kindOf(entry(5, { refusal: { code: 'x' }, content: { body: 'no' } })),
    'refusal',
  )
  assertEquals(kindOf(entry(6, {})), undefined)
})

let store = (): Graph => {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  g.apply([
    { entity: { eid: S }, session: { id: 'one' } },
    { entity: { eid: M }, model: { name: 'fake' } },
    { entity: { eid: T }, tool: { name: 'echo' } },
  ])
  return g
}

// One shape's transcript under eids of its own, every reference among them
// renamed too, so all the shapes share one store as sessions side by side.
let apart = (name: string, entries: Bundle[]): Bundle[] => {
  let eids = new Set([S, ...entries.map((b) => b.entity.eid)])
  let own = (v: unknown): unknown =>
    typeof v == 'string'
      ? eids.has(v) ? `${name}/${v}` : v
      : Array.isArray(v)
      ? v.map(own)
      : v && typeof v == 'object'
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, own(x)]))
      : v
  return [{ entity: { eid: S }, session: { id: name } }, ...entries]
    .map((b) => own(b) as Bundle)
}

for (let typed of [false, true]) {
  let v = typed
    ? loadVocab([
      sessionDoc,
      toolsDoc,
      modelDoc,
      fileDoc,
      kernelDoc,
      effectDoc,
      archetypeDoc,
    ], [kernelKeywords, blobKeywords])
    : vocab
  let d = mem()
  let storage1 = storage(d, v, {
    derived: { ...sessionDerived(v, blobRead(v)), ...blobRead(v) },
  })
  storage1.install()
  for (let stmt of blobSchema()) d.query(stmt)
  let g = graph({
    storage: storage1,
    vocab: v,
    plugins: [blobs(v, sqliteBlobs(statements(d)))],
  })
  g.apply([{ entity: { eid: M }, model: { name: 'fake' } }, {
    entity: { eid: T },
    tool: { name: 'echo' },
  }])
  g.apply(shapes.flatMap(([name, entries]) => apart(name, entries)), {
    trusted: true,
  })
  // Named sessions are tested one by one, as a few named owners always are.
  let named = qeq('entity.eid', list(...shapes.map(([n]) => `${n}/${S}`)))
  let results = shapes.filter(([, entries]) => {
    let latest = entries.at(-1)
    return latest?.result && latest.output
  })
  let rows = g.read(all(
    qeq('entity.eid', list(...results.map(([n]) => `${n}/${S}`))),
    fields('session.status'),
  )) as Bundle[]
  let by = new Map(
    rows.map((b) => [b.entity.eid, (b.session as { status: string }).status]),
  )
  let scoped = results.map(([name, , word]) => [
    name,
    by.get(`${name}/${S}`),
    word,
  ])
  test(`scoped result status matches the rule (archetypes: ${typed})`, () => {
    assertEquals(
      scoped.map(([name, got]) => [name, got]),
      scoped.map(([name, , want]) => [name, want]),
    )
  })
  let ends = new Set(
    (g.read(all(
      named,
      qeq('session.status', list('stopped', 'failed')),
      fields('entity.eid'),
    )) as Bundle[]).map((b) => b.entity.eid),
  )
  let terminal = shapes.map(([name, , word]) => [
    name,
    ends.has(`${name}/${S}`),
    ['stopped', 'failed'].includes(word),
  ])
  let masked = shapes.filter(([, , word]) =>
    ['stopped', 'failed'].includes(word)
  ).slice(0, 4).flatMap(([name]) =>
    ['stop', 'exception', 'interrupted', 'session'].map((comp) => {
      let id = `${name}/${S}`
      let opts = { visibility: { components: { [comp]: `!${comp}` } } }
      let [row] = g.read(
        all(
          qeq('entity.eid', id),
          fields('session.status'),
        ),
        opts,
      ) as Bundle[]
      let matched = g.read(
        all(
          qeq('entity.eid', id),
          qeq('session.status', list('stopped', 'failed')),
          fields('entity.eid'),
        ),
        opts,
      ) as Bundle[]
      let status = (row?.session as { status?: string })?.status ?? ''
      return [
        name,
        comp,
        matched.length > 0,
        ['stopped', 'failed'].includes(status),
      ]
    })
  )
  let outputs = shapes.filter(([name]) =>
    [
      'a harness turn answered',
      'askless interrupted unanswered call beside output',
      'askless unresolved progress beside output',
      'prose beside current progress still permits continuation',
      'assistant final while a progressed older call is pending',
    ].includes(name)
  ).map(([name, entries]) => {
    let opts = { visibility: { components: { output: '!output' } } }
    let id = `${name}/${S}`
    let expected = statusOf(entries.map(({ output: _, ...row }) => row))
    let got = storage1.get([id], ['session'], opts)
    let read = g.read(
      all(qeq('entity.eid', id), fields('session.status')),
      opts,
    ) as Bundle[]
    let filtered = g.read(
      all(
        qeq('entity.eid', id),
        qeq('session.status', expected),
        fields('entity.eid'),
      ),
      opts,
    ) as Bundle[]
    return { name, expected, got, read, filtered }
  })
  test(`hidden outputs contribute no status facts (archetypes: ${typed})`, () => {
    for (let { name, expected, got, read, filtered } of outputs) {
      assertEquals(
        (got[0]?.session as { status: string })?.status,
        expected,
        name,
      )
      assertEquals(
        (read[0]?.session as { status: string })?.status,
        expected,
        name,
      )
      assertEquals(filtered.length, 1, name)
    }
  })
  test(`terminal predicates follow component masks (archetypes: ${typed})`, () => {
    assertEquals(
      masked.map(([name, comp, got]) => [name, comp, got]),
      masked.map(([name, comp, , want]) => [name, comp, want]),
    )
  })
  test(`terminal predicates match every transcript shape (archetypes: ${typed})`, () => {
    // The shapes whose terminal predicate disagrees with their word.
    assertEquals(
      terminal.filter(([, got, want]) => got != want).map(([name]) => name),
      [],
    )
  })
  test(`one session's filter matches every transcript shape (archetypes: ${typed})`, () => {
    let sets = [
      ['pending', 'running'],
      ['stopped', 'failed'],
      ['queued', 'empty'],
    ]
    let wrong = sets.flatMap((words) => {
      let got = (g.read(all(
        named,
        qeq('session.status', list(...words)),
        fields('session.id'),
      )) as Bundle[]).map((b) => (b.session as { id: string }).id)
      let want = shapes.filter(([, , word]) => words.includes(word))
        .map(([name]) => name)
      return [
        ...got.filter((name) => !want.includes(name)),
        ...want.filter((name) => !got.includes(name)),
      ].map((name) => `${name}: ${words}`)
    })
    assertEquals(wrong, [])
  })
  test(`the SQL view answers the same word as the rule (archetypes: ${typed})`, () => {
    let want = Object.fromEntries(shapes.map(([name, , w]) => [name, w]))
    // Each word filters exactly the transcripts in that shape.
    for (let word of new Set(Object.values(want))) {
      let found = (g.read(line`.session.status=${word}`) as Bundle[])
        .map((b) => (b.session as { id: string }).id).filter((id) =>
          id != 'one'
        )
      assertEquals(
        found.sort(),
        shapes.filter(([, , w]) => w == word).map(([name]) => name).sort(),
        `filters as ${word}`,
      )
    }
    for (
      let words of [
        ['pending', 'running', 'queued'],
        ['failed', 'empty', 'not-a-status'],
      ]
    ) {
      let found = (g.read(
        line`.session.status=${words} .fields=session.id`,
      ) as Bundle[]).map((b) => (b.session as { id: string }).id).filter((id) =>
        id != 'one'
      )
      assertEquals(
        found.sort(),
        shapes.filter(([, , word]) => words.includes(word)).map(([name]) =>
          name
        ).sort(),
        `membership ${words}`,
      )
    }
    // The two words this package owns. A host composing its own properties onto
    // `session` (the fleet does) reads those beside them, and they are its.
    let read = Object.fromEntries(
      (g.read('.session') as Bundle[]).map((b) => {
        let { id, status } = b.session as { id: string; status: string }
        return [id, status]
      }),
    )
    delete read.one
    assertEquals(read, want)
  })
}

// The status is computed from the entries, and an entity that is not a session
// at all has none: the model and the tool rows read `empty` too, so
// `.session.status=empty` answered with the whole graph (T-37730). A qualified
// path names the component as much as the property, and @yaks/sql says so for
// every derived read.
test('a status filter answers only the entities wearing session', () => {
  let g = store()
  let eids = (q: string) =>
    (g.read(whole(q)) as Bundle[]).map((b) => b.entity.eid)
  assertEquals(eids('.session.status=empty'), [S])
  // and a session that has entries leaves the empty answer, without the
  // model and the tool ever joining it
  g.apply([request(1)], { trusted: true })
  assertEquals(eids('.session.status=empty'), [])
  assertEquals(eids('.session.status=pending'), [S])
  // `!over`, the way the harness asks for the sessions still going
  assertEquals(eids('.session&.session.status!=settled,stopped,failed'), [S])
})

test('one transcript stays settled beside other transcripts with open work', () => {
  let g = store()
  g.apply([
    { entity: { eid: 'open' }, session: { id: 'open' } },
    { entity: { eid: 'flight' }, session: { id: 'flight' } },
    { entity: { eid: 'abandoned' }, session: { id: 'abandoned' } },
    request(1),
    entry(2, { ask: { to: M } }),
    said(3, 'e2'),
    {
      entity: { eid: 'open-call' },
      entry: { session: 'open', seq: 1 },
      call: { to: T },
    },
    {
      entity: { eid: 'flight-attempt' },
      entry: { session: 'flight', seq: 1 },
      attempt: { by: S },
    },
    {
      entity: { eid: 'abandoned-call' },
      entry: { session: 'abandoned', seq: 1 },
      call: { to: T },
      execution: {},
    },
  ], { trusted: true })
  let [read] = g.get([S]) as Bundle[]
  assertEquals((read.session as { status: string }).status, 'settled')
  assertEquals(
    (g.read('.session.status=settled') as Bundle[]).map((b) => b.entity.eid),
    [S],
  )
})

test('usingBefore is the newest using at or before a seq', () => {
  let entries = [
    entry(1, { content: { body: 'a' }, using: { model: 'a' } }),
    entry(2, { ask: { to: 'a' }, using: { model: 'a' } }),
    entry(3, { content: { body: 'b' }, using: { model: 'b' } }),
  ]
  assertEquals(usingBefore(entries)?.model, 'b')
  assertEquals(usingBefore(entries, 2)?.model, 'a')
  assertEquals(usingBefore([input(1)]), undefined)
})

test('passive notices do not change settled, stopped or empty status', () => {
  let notice = entry(10, { notice: {}, content: { body: 'context' } })
  assertEquals(statusOf([notice]), 'empty')
  assertEquals(statusOf([said(3, 'e2'), notice]), 'settled')
  assertEquals(statusOf([entry(3, { stop: {} }), notice]), 'stopped')
})

test('the ended mark stops what its entries leave unfinished, and nothing else', () => {
  assertEquals(statusOf([input(1)], { ended: true }), 'stopped')
  assertEquals(statusOf([input(1), said(2, S)], { ended: true }), 'settled')
  assertEquals(statusOf([], { ended: true }), 'empty')
  assertEquals(
    statusOf([entry(1, { exception: {}, content: { body: 'x' } })], {
      ended: true,
    }),
    'failed',
  )
})

test('the SQL rule reads the ended mark as the rule over bundles does', () => {
  let shapes: [Bundle[], string][] = [
    [[], 'empty'],
    [[input(1)], 'stopped'],
    [[input(1), said(2, S)], 'settled'],
    [[input(1), entry(2, { exception: {}, content: { body: 'x' } })], 'failed'],
    [[input(1), entry(2, { ask: { through: 'e1' } })], 'stopped'],
    [[input(1), entry(2, { ask: { through: 'e1' }, attempt: {} })], 'settled'],
    [[input(1), entry(2, { ask: { through: 'e1' }, exception: {} })], 'failed'],
    [[
      input(1),
      entry(2, {
        ask: { through: 'e1' },
        interrupted: {},
        failed: {},
      }),
    ], 'failed'],
  ]
  // Every shape is an ended session of its own in one store.
  let g = store()
  let at = shapes.map((_, i) => `${i}/${S}`)
  g.apply(
    shapes.flatMap(([entries], i) =>
      apart(`${i}`, entries).map((b) =>
        b.session ? { ...b, session: { id: `${i}`, ended: true } } : b
      )
    ),
    { trusted: true },
  )
  let want = shapes.map(([, status]) => status)
  assertEquals(
    shapes.map(([entries]) => statusOf(entries, { ended: true })),
    want,
  )
  assertEquals(
    (g.get(at) as Bundle[]).map((b) => (b.session as Comp).status),
    want,
  )
  for (let word of ['stopped', 'failed', 'settled', 'empty', 'running']) {
    let found = (g.read(all(
      qeq('entity.eid', list(...at)),
      qeq('session.status', word),
      fields('entity.eid'),
    )) as Bundle[]).map((b) => b.entity.eid)
    assertEquals(
      found.sort(),
      at.filter((_, i) => want[i] == word).sort(),
      word,
    )
  }
})

test('a process of its own owes what its entries leave owing, until it exits', () => {
  let process = { process: true }
  assertEquals(statusOf([request(1)]), 'pending')
  assertEquals(statusOf([request(1)], process), 'running')
  assertEquals(statusOf([request(1), said(2, S)], process), 'settled')
  assertEquals(statusOf([request(1)], { ...process, ended: true }), 'stopped')
  let g = store()
  g.apply([request(1)], { trusted: true })
  let now = () => ((g.get([S]) as Bundle[])[0].session as Comp).status
  let found = (word: string) =>
    (g.read(line`.session.status=${word}`) as Bundle[]).map((b) => b.entity.eid)
  assertEquals([now(), found('pending')], ['pending', [S]])
  g.apply([{ entity: { eid: S }, process: { pid: 7 } }])
  assertEquals([now(), found('running'), found('pending')], [
    'running',
    [S],
    [],
  ])
  g.apply([{ entity: { eid: S }, exit: { code: 0 } }])
  assertEquals([now(), found('pending')], ['pending', [S]])
})

test('a reply read from a harness ends its turn after the request it answers', () => {
  let line = imported(
    subagent({
      type: 'assistant',
      isSidechain: true,
      message: {
        id: 'r2',
        model: 'fake',
        content: [{ type: 'text', text: 'done' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }),
    { session: S, file: child, path: 'child.jsonl', line: 5 },
  ).filter((b) => b.entry)
  assertEquals(line.map((b) => kindOf(b)), ['ask', 'output'])
  let turn = line.map((b, i) => ({
    ...b,
    entry: { session: S, seq: 5 + i },
  }))
  assertEquals(statusOf([...subagentRun.slice(0, 4), ...turn]), 'settled')
})

test('a harness ending stays ended while its importer catches up, then clears on resume', () => {
  let g = store()
  g.apply([{ entity: { eid: S }, session: { ended: true } }])
  g.apply([input(1)], { trusted: true })
  assertEquals(statusOf([input(1)], { ended: true }), 'stopped')
  assertEquals((g.read('.session.status=stopped') as Bundle[]).length, 1)
  g.apply([{ entity: { eid: S }, session: { ended: null } }])
  g.apply([input(3)], { trusted: true })
  assertEquals((g.read('.session.status=running') as Bundle[]).length, 1)
})

// Where an app's transcripts live, a Durable Object's SQLite, workerd refuses
// an expression past 100 deep, and the active-session query nests the status inside
// a union: the query a worker coming up asks for the turns nobody wrote down.
let durableOwed = (() => {
  let s = held(durable(), vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  g.apply([
    { entity: { eid: S }, session: { id: 'one' } },
    { entity: { eid: 'idle' }, session: { id: 'idle' } },
    { entity: { eid: M }, model: { name: 'fake' } },
    request(1),
  ], { trusted: true })
  let owed = (g.read(
    '.session.status=pending,running,queued (.entries.using|.entries.ask)',
  ) as Bundle[]).map((b) => b.entity.eid)
  return owed
})()

test('active transcripts can be queried in a Durable Object', () => {
  assertEquals(durableOwed, [S])
})

// SQLite's statement counters measure engine work, not the number of returned
// bundles. A transcript lookup returning one row used to visit its history, so
// each status is read twice, with more history between, and must cost the same
// engine steps both times.
test('session status seeks its own turn without reading unrelated asks', () => {
  let lib = Deno.dlopen(sqlitePath, {
    sqlite3_next_stmt: {
      parameters: ['pointer', 'pointer'],
      result: 'pointer',
    },
    sqlite3_stmt_status: {
      parameters: ['pointer', 'i32', 'i32'],
      result: 'i32',
    },
  })
  let db = new Database(':memory:')
  try {
    let d = driver(db)
    let s = storage(d, vocab, { derived: sessionDerived(vocab) })
    s.install()
    // The status is read as its whole expression, past the store, so every
    // table it names stands.
    s.raise()
    let g = graph({ storage: s, vocab })
    g.apply([
      { entity: { eid: S }, session: { id: 'long' } },
      { entity: { eid: 'legacy' }, session: { id: 'legacy' } },
    ])
    g.apply([
      { entity: { eid: 'sparse' }, session: { id: 'sparse' } },
      {
        entity: { eid: 'sparse-input' },
        entry: { session: 'sparse', seq: 1 },
        content: { body: 'hi' },
      },
    ], { trusted: true })
    // Whole turns (input, ask, reply) on the long transcript, and stops and
    // notices on the unsequenced one, which ends stopped.
    let turns = 0
    let legacy = 0
    let grow = (n: number, stops: number) => {
      g.apply(
        Array.from({ length: n }, () => {
          let i = turns++
          return i % 3 == 0
            ? input(i + 1)
            : i % 3 == 1
            ? entry(i + 1, { ask: { through: `e${i}` }, attempt: {} })
            : said(i + 1, `e${i}`)
        }),
        { trusted: true },
      )
      g.apply(
        Array.from({ length: stops }, () => {
          let i = legacy++
          return {
            entity: { eid: `legacy-${i}` },
            entry: { session: 'legacy' },
            ...i % 2 ? { stop: {} } : { notice: {} },
          }
        }),
        { trusted: true },
      )
    }
    let cost = (eid: string, expected: string) => {
      let [owner] = d.query(
        select({
          cols: [col('id')],
          from: table('entity'),
          where: eq(col('eid'), val(eid)),
        }),
      )
      let query = select({
        cols: [
          sessionDerived(vocab)['session.status'].expr(val(Number(owner.id))),
        ],
      })
      let compiled = render(query, undefined, undefined, d.stored?.v)
      let plan = d.query({ t: 'explain query plan', of: query }).map((r) =>
        String(r.detail)
      ).join('\n')
      assert(plan.includes(indexName(vocab, 'entry', ['session', 'seq'])), plan)
      let entry = vocab.stored('entry')
      assert(
        !plan.split('\n').some((line) =>
          line.startsWith(`SCAN ${entry} `) || /^SCAN e\b/.test(line)
        ),
        plan,
      )
      let statement = db.prepare(compiled.sql)
      try {
        assertEquals(
          Object.values(statement.get(...compiled.params)!)[0],
          expected,
        )
        let handle = lib.symbols.sqlite3_next_stmt(db.unsafeHandle, null)
        let steps = lib.symbols.sqlite3_stmt_status(handle, 4, 0)
        assert(steps < 2000, `${eid} status executed ${steps} VM steps`)
        return steps
      } finally {
        statement.finalize()
      }
    }
    let costs = () => ({
      [S]: cost(S, 'settled'),
      sparse: cost('sparse', 'running'),
      legacy: cost('legacy', 'stopped'),
    })
    // Past 64 asks, the status searches a transcript's unsequenced range
    // rather than every ask, so both reads take the same path.
    grow(198, 10)
    let before = costs()
    grow(30, 10)
    assertEquals(costs(), before)
  } finally {
    db.close()
    lib.close()
  }
})

test('an unsequenced request written before the append hook is still owed', () => {
  let g = store()
  g.apply([{
    entity: { eid: 'unsequenced' },
    entry: { session: S },
    content: { body: 'hi' },
    using: { model: M },
  }], { trusted: true })
  let [row] = g.get([S]) as Bundle[]
  assertEquals((row.session as { status: string }).status, 'pending')
})

for (let typed of [false, true]) {
  test(`unsequenced legacy asks retain interruption verdict (${typed})`, () => {
    let v = typed
      ? loadVocab([
        sessionDoc,
        toolsDoc,
        modelDoc,
        fileDoc,
        kernelDoc,
        effectDoc,
        archetypeDoc,
      ], [kernelKeywords])
      : vocab
    let st = storage(mem(), v, { derived: sessionDerived(v) })
    st.install()
    let g = graph({ storage: st, vocab: v })
    g.apply([{ entity: { eid: M }, model: { name: 'fake' } }, {
      entity: { eid: T },
      tool: { name: 'echo' },
    }])
    let name =
      'a failure the provider may yet answer is pending: the pool asks again'
    let entries = shapes.find(([n]) => n == name)![1]
    g.apply(
      apart(name, entries).map((b) =>
        b.entry
          ? {
            ...b,
            entry: { ...(b.entry as Record<string, unknown>), seq: null },
          }
          : b
      ),
      { trusted: true },
    )
    assertEquals(
      ((g.read('.session') as Bundle[])[0].session as { status: string })
        .status,
      'pending',
    )
  })
}

test('progress is projected as a result but only final results close calls', () => {
  let entries = asyncTurn()
  assertEquals(kindOf(entries.at(-1)!), 'result')
  assertEquals(openCalls(entries).map((b) => b.entity.eid), ['e3'])
  assertEquals(modelReady(entries), true)
  assertEquals(modelReady(asyncReply()), false)
  let finished = [...asyncReply(), entry(7, { result: { call: 'e3' } })]
  assertEquals(openCalls(finished), [])
  assertEquals(modelReady(finished), true)
})

let aspectEntries = [
  entry(1, { using: { model: 'a' }, sending: { instructions: 'base' } }),
  entry(2, { using: { model: 'b' } }),
  entry(3, { sending: { tools: [] } }),
  entry(4, {
    ask: { to: 'a', through: 'e1' },
    using: { model: 'a' },
    sending: { instructions: 'base' },
  }),
]
test('model and sent context selections survive independently across late asks', () => {
  assertEquals(usingBefore(aspectEntries)?.model, 'b')
  assertEquals(sendingBefore(aspectEntries, 2), { instructions: 'base' })
  assertEquals(sendingBefore(aspectEntries), { tools: [] })
})

// A status read while the runner writes reads the transcript after the write
// or before it, never half of each: an ask that completes, with the call it
// made, while its lines are being read does not read settled.
let split = store()
await split.apply([
  {
    entity: { eid: 'split-in' },
    entry: { session: S, seq: 1 },
    content: { body: 'Look it up' },
    using: { model: M },
  },
  {
    entity: { eid: 'split-ask' },
    entry: { session: S, seq: 2 },
    ask: { to: M, through: 'split-in' },
    attempt: { by: S },
  },
], { trusted: true })
let wrote = false
let during = {
  ...split,
  get: async (...args: Parameters<Graph['get']>) => {
    if (!wrote && args[0].includes('split-ask')) {
      wrote = true
      await split.apply([
        {
          entity: { eid: 'split-call' },
          entry: { session: S, seq: 3 },
          call: { to: T, id: 'c', source: 'split-ask' },
          content: { body: '{}' },
        },
        { entity: { eid: 'split-ask' }, attempt: { by: null } },
      ], { trusted: true })
    }
    return await split.get(...args)
  },
} as Graph
let midway = await entryStatus(during, S)

test('an ask completing with its call while its status is read reads running', () => {
  assert(wrote)
  assertEquals(midway, 'running')
})
