import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { tasks, type TraceEvent, type TraceRead, tracing } from './trace.ts'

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

test('back-to-back long tasks each keep their own events', () => {
  let changed = (ms: number, reason: string) => ({
    name: 'StyleRecalcInvalidationTracking',
    ph: 'I',
    ts: ms * 1000,
    pid: 1,
    tid: 1,
    args: { data: { reason } },
  })
  let found = tasks(
    [
      ...thread(
        ['RunTask', 50, 50],
        ['Layout', 60, 20],
        ['RunTask', 0, 50],
        ['Paint', 10, 30],
      ),
      changed(50, 'second'),
      changed(0, 'first'),
    ],
    { name: 'yak-trace', ms: 0 },
  )
  assertEquals(found.map(({ at, spent, why }) => ({ at, spent, why })), [
    {
      at: 0,
      spent: [['paint', 30], ['task', 20]],
      why: [['restyled first', 1]],
    },
    {
      at: 50,
      spent: [['task', 30], ['layout', 20]],
      why: [['restyled second', 1]],
    },
  ])
})

test('a trace twice as long takes about twice the reading, not four times', () => {
  let reads = (long: number) => {
    let n = 0
    let events = thread(
      ...Array.from({ length: long }, (_, i): [string, number, number][] => [
        ['RunTask', i * 50, 40],
        ['Layout', i * 50 + 1, 10],
        ['Paint', i * 50 + 20, 10],
      ]).flat(),
    ).map((e) =>
      Object.defineProperty({ ...e }, 'ts', {
        get: () => {
          n++
          return e.ts
        },
      })
    )
    assertEquals(tasks(events, { name: 'yak-trace', ms: 0 }).length, long)
    return n
  }
  let [once, twice] = [reads(200), reads(400)]
  assert(twice < once * 3, `${once} reads, then ${twice}`)
})

test('a trace read as it arrives counts every event and keeps its long tasks', async () => {
  let hears = new Map<string, (said: unknown) => void>()
  let said = [
    thread(['RunTask', 10, 100], [
      'FunctionCall',
      11,
      58,
      'https://yaks.app/a.js',
    ]),
    [
      { name: 'Unread', ph: 'I', ts: 12_000, pid: 1, tid: 1 },
      {
        name: 'LayoutInvalidationTracking',
        ph: 'I',
        ts: 13_000,
        pid: 1,
        tid: 1,
        args: { data: { nodeName: 'DIV', reason: 'Added to layout' } },
      },
      {
        name: 'UpdateLayoutTree',
        ph: 'X',
        ts: 80_000,
        dur: 20_000,
        pid: 1,
        tid: 1,
        args: { elementCount: 7 },
      },
    ],
  ]
  let readings: Parameters<TraceRead>[] = []
  let ms = 0
  let stop = await tracing({
    on: (event: string, hear: (said: unknown) => void) =>
      hears.set(event, hear),
    send: (method: string) => {
      if (method == 'Tracing.end') {
        ms += 1200
        for (let value of said) hears.get('Tracing.dataCollected')?.({ value })
        hears.get('Tracing.tracingComplete')?.({})
      }
      return Promise.resolve({ result: { value: 1000 } })
    },
  }, {
    now: () => ms,
    after: (_delay, tick) => {
      ms += 42
      tick()
      return () => {}
    },
  }, (...reading) => readings.push(reading))
  let found = await stop()
  assertEquals(readings, [
    ['collecting', { ms: 0, events: 0, retained: 0 }],
    ['collected', { ms: 1200, events: 7, retained: 6 }],
    ['summarized', { ms: 42, events: 7, retained: 6 }],
  ])
  assertEquals([found.events, found.marked], [7, true])
  assertEquals(
    found.tasks.map(({ at, spent, styled, why }) => ({
      at,
      spent,
      styled,
      why,
    })),
    [{
      at: 1010,
      spent: [['js a.js', 58], ['task', 22], ['style', 20]],
      styled: 7,
      why: [['relaid Added to layout DIV', 1]],
    }],
  )
})
