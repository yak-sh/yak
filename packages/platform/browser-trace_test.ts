import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { tasks, type TraceEvent } from './browser-trace.ts'

// A main thread's events, each [name, start ms, length ms, url?].
let thread = (...said: [string, number, number, string?][]): TraceEvent[] => [
  {
    name: 'thread_name',
    ph: 'M',
    ts: 0,
    pid: 1,
    tid: 1,
    args: { name: 'CrRendererMain' },
  },
  { name: 'yak-trace', ph: 'R', ts: 0, pid: 1, tid: 1 },
  ...said.map(([name, at, ms, url]) => ({
    name,
    ph: 'X',
    ts: at * 1000,
    dur: ms * 1000,
    pid: 1,
    tid: 1,
    ...url ? { args: { data: { url } } } : {},
  })),
]

test('a long task is split by what it spent its time on', () => {
  let [task] = tasks(
    thread(
      ['RunTask', 10, 100],
      ['FunctionCall', 11, 58, 'https://yaks.app/_yak/_navigate.1.js?v'],
      ['Layout', 20, 30],
      ['v8.callFunction', 55, 10],
      ['FireAnimationFrame', 75, 30],
      ['FunctionCall', 75, 30, 'https://yaks.app/_yak/_fit.2.js'],
      ['UpdateLayoutTree', 80, 20],
    ),
    { name: 'yak-trace', ms: 1000 },
  )
  assertEquals(task, {
    at: 1010,
    ms: 100,
    spent: [
      ['layout', 30],
      ['js _navigate.1.js', 28],
      ['style', 20],
      ['task', 12],
      ['js _fit.2.js', 10],
    ],
    styled: 0,
    laid: 0,
    why: [],
    hot: [],
    under: [],
  })
})

test('a long task says why its style and layout were redone', () => {
  let at = (name: string, ms: number, data: Record<string, unknown>) => ({
    name,
    ph: 'I',
    ts: ms * 1000,
    pid: 1,
    tid: 1,
    args: { data },
  })
  let frame = "DIV class='Shell Frame'"
  let [task] = tasks(
    [
      ...thread(['RunTask', 10, 100]),
      at('ScheduleStyleInvalidationTracking', 12, {
        nodeName: frame,
        changedClass: 'Talk-app',
      }),
      at('StyleRecalcInvalidationTracking', 13, {
        nodeName: frame,
        reason: 'Related style rule',
        subtree: true,
      }),
      ...[14, 15].map((ms) =>
        at('StyleInvalidatorInvalidationTracking', ms, {
          reason: 'Invalidation set matched class',
        })
      ),
      at('LayoutInvalidationTracking', 16, {
        nodeName: "SECTION id='app'",
        reason: 'Added to layout',
      }),
      at('StyleRecalcInvalidationTracking', 200, { reason: 'later' }),
    ],
    { name: 'yak-trace', ms: 0 },
  )
  assertEquals(task.why, [
    ['invalidated Invalidation set matched class', 2],
    [`changed class Talk-app on ${frame}`, 1],
    [`restyled Related style rule subtree ${frame}`, 1],
    ["relaid Added to layout SECTION id='app'", 1],
  ])
})

test('a short task and another thread are left out', () => {
  let other = { name: 'RunTask', ph: 'X', ts: 0, dur: 90_000, pid: 2, tid: 9 }
  assertEquals(
    tasks([...thread(['RunTask', 0, 20]), other], { name: 'yak-trace', ms: 0 }),
    [],
  )
})

test('a long task says how many elements it styled and objects it laid out', () => {
  let events = thread(['RunTask', 0, 50], ['UpdateLayoutTree', 1, 10], [
    'Layout',
    20,
    20,
  ])
  events[3].args = { elementCount: 700 }
  events[4].args = { beginData: { dirtyObjects: 4000 } }
  let [task] = tasks(events, { name: 'yak-trace', ms: 0 })
  assertEquals([task.styled, task.laid], [700, 4000])
})

test('a long task names the functions its samples found running', () => {
  let frame = (functionName: string, lineNumber: number) => ({
    functionName,
    url: 'https://yaks.app/_yak/_page-client.1.js',
    lineNumber,
  })
  let events: TraceEvent[] = [
    ...thread(['RunTask', 10, 50]),
    {
      name: 'Profile',
      ph: 'P',
      id: '0x1',
      ts: 0,
      pid: 1,
      tid: 1,
      args: { data: { startTime: 0 } },
    },
    {
      name: 'ProfileChunk',
      ph: 'P',
      id: '0x1',
      ts: 0,
      pid: 1,
      tid: 7,
      args: {
        data: {
          cpuProfile: {
            nodes: [
              { id: 1, callFrame: frame('(program)', -1) },
              { id: 2, callFrame: frame('land', 40) },
              { id: 3, callFrame: frame('', 9) },
              { id: 4 },
              // A builtin: V8 writes no url or line for it.
              { id: 5, callFrame: { functionName: 'parse' } },
            ],
            samples: [1, 2, 5, 3, 4],
          },
          // 5 ms in, then 20, 30, 50 and 55 ms, in microseconds; the last
          // sample names no function or file.
          timeDeltas: [5000, 15000, 10000, 20000, 5000],
        },
      },
    },
  ]
  let [task] = tasks(events, { name: 'yak-trace', ms: 0 })
  assertEquals(task.hot, [
    ['parse', 20],
    ['land@_page-client.1.js:41', 10],
    ['(anonymous)@_page-client.1.js:10', 5],
    ['(anonymous)', 5],
  ])
})

test('a long task names the calls most of its time ran under', () => {
  let node = (id: number, functionName: string, parent?: number) => ({
    id,
    parent,
    callFrame: {
      functionName,
      url: 'https://yaks.app/_yak/a.js',
      lineNumber: 0,
    },
  })
  let events: TraceEvent[] = [
    ...thread(['RunTask', 0, 100]),
    { name: 'Profile', ph: 'P', id: '0x2', ts: 0, pid: 1, tid: 1 },
    {
      name: 'ProfileChunk',
      ph: 'P',
      id: '0x2',
      ts: 0,
      pid: 1,
      tid: 7,
      args: {
        data: {
          cpuProfile: {
            nodes: [
              node(1, '(root)'),
              node(2, 'onmessage', 1),
              node(3, 'draw', 2),
              node(4, 'paint', 3),
              node(5, 'ack', 2),
              node(6, 'morph', 4),
              node(7, 'fragment', 4),
            ],
            // paint holds 70 of 100 ms, split 40 and 30 below it.
            samples: [6, 6, 6, 6, 7, 7, 7, 5, 5, 5],
          },
          timeDeltas: Array(10).fill(10_000),
        },
      },
    },
  ]
  let [task] = tasks(events, { name: 'yak-trace', ms: 0 })
  assertEquals(task.under, ['onmessage@a.js:1', 'draw@a.js:1', 'paint@a.js:1'])
})
