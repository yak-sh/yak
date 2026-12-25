import * as io from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, type Comp, type Graph, graph } from '@yaks/graph'
import type { Plugin } from '@yaks/graph/plugin'
import { Refused } from '@yaks/graph/errors'
import { toolEid } from '@yaks/tools'
import { ids, locked, pages, store, transcriptGraph } from './testing.ts'
import { sessions } from './plugin.ts'
import { claude, gemini } from './readers.ts'
import { callOf, pull, quote, rest, tail } from './tail.ts'

let c = (b: Bundle | undefined, name: string) => b?.[name] as Comp | undefined

let human = { origin: { kind: 'human' } }
let typed = (text: string, at = '2026-09-01T00:00:00.000Z') => ({
  type: 'user',
  message: { content: text },
  timestamp: at,
  ...human,
})
let reply = (...content: unknown[]) => ({
  type: 'assistant',
  message: { content },
})
let use = {
  type: 'tool_use',
  id: 'toolu_1',
  name: 'Bash',
  input: { command: 'ls' },
}
let answer = {
  type: 'user',
  message: {
    content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a b' }],
  },
}

// A transcript file and the graph that reads it; callers choose their graph seam.
let fixture = (g: Graph = locked(store())) => {
  let dir = memory()
  let path = `${dir}/one.jsonl`
  let log = (...lines: unknown[]) =>
    io.writeTextFileSync(
      path,
      lines.map((l) => typeof l == 'string' ? l : JSON.stringify(l)).join(
        '\n',
      ) + '\n',
      { append: true },
    )
  return {
    g,
    log,
    path,
    free: () => io.removeSync(dir, { recursive: true }),
  }
}
let file = async (
  body: (
    g: Graph,
    log: (...lines: unknown[]) => void,
    path: string,
  ) => Promise<void>,
) => {
  let f = fixture()
  try {
    await body(f.g, f.log, f.path)
  } finally {
    f.free()
  }
}

// Each incremental-reading case keeps its file and configured graph for the module.
let prepared = async (...lines: unknown[]) => {
  let f = fixture(transcriptGraph(pages))
  f.g.apply([{ entity: { eid: ids.run1 }, session: {} }])
  f.log(...lines)
  return { ...f, t: await tail(f.g, f.path, { session: ids.run1 }) }
}
let advancing = await prepared(typed('one'))
await pull(advancing.g, advancing.t, claude)
let unchangedCount = await pull(advancing.g, advancing.t, claude)
advancing.log(reply({ type: 'text', text: 'two' }))
let addedCount = await pull(advancing.g, advancing.t, claude)
let stopping = await prepared(typed('one'), typed('two'), typed('three'))
let stop = new AbortController()
let first = (e: Record<string, unknown>) => (stop.abort(), claude(e))
let stoppedCount = await pull(stopping.g, stopping.t, first, {
  signal: stop.signal,
})
let stoppedLine =
  (await tail(stopping.g, stopping.path, { session: ids.run1 })).line
let separate = await prepared(typed('one'), typed('two'))
await pull(separate.g, separate.t, claude)
let other = `${separate.path}.other`
io.writeTextFileSync(other, JSON.stringify(typed('elsewhere')) + '\n')
let otherTail = await tail(separate.g, other, { session: ids.run1 })

// A session's transcript, in entry order, as the kinds each entry wears.
let told = async (g: Graph, session: string) =>
  (await g.read(line`.entry.session=${session}&.order=entry.seq&*`)).map((b) =>
    ['content', 'output', 'reasoning', 'notice', 'call', 'result']
      .filter((k) => b[k]).join('+')
  )

test('a transcript file becomes the session it names, at full depth', () =>
  file(async (g, log, path) => {
    log(
      typed('fix it'),
      reply({ type: 'thinking', thinking: 'look first' }, use),
      'not json at all',
      answer,
      reply({ type: 'text', text: 'fixed' }),
    )
    let t = await tail(g, path, { id: 'fresh' })
    assertEquals(await pull(g, t, claude, { person: ids.ada }), 5)
    let [s] = await g.read('.session.id=fresh&*')
    assertEquals(c(s, 'session')?.operator, true)
    assertEquals(await told(g, s.entity.eid), [
      'content',
      'content+output+reasoning',
      'call',
      'content+result',
      'content+output',
    ])
    let [input] = await g.read(
      line`.entry.session=${s.entity.eid}&.order=entry.seq&*`,
    )
    assertEquals(c(input, 'created')?.by, ids.ada)
    assertEquals(c(input, 'created')?.at, '2026-09-01T00:00:00.000Z')
    // The call names its tool, and its result says it went through.
    let call = callOf(s.entity.eid, 'toolu_1')
    let [made] = await g.get([call])
    assertEquals(c(made, 'call')?.to, toolEid('Bash'))
    assertEquals(c(made, 'execution'), { state: 'done', by: s.entity.eid })
    let [tool] = await g.get([toolEid('Bash')])
    assertEquals(c(tool, 'tool')?.name, 'Bash')
  }))

test('a quote keeps one unread authored line for the duty to append in order', () =>
  file(async (g, log, path) => {
    let session = ids.run1
    log(typed('read earlier'))
    let t = await tail(g, path, { session })
    await pull(g, t, claude, { person: ids.ada })
    log(
      reply({ type: 'text', text: 'keep this phrase' }),
      {
        type: 'system',
        subtype: 'compact_boundary',
        timestamp: '2026-09-02T00:00:00.000Z',
      },
      typed('keep this phrase'),
      typed('another new input', '2026-09-03T00:00:00.000Z'),
      typed('please keep this phrase', '2026-09-03T00:01:00.000Z'),
    )
    let read = (event: Record<string, unknown>) => {
      if ((event.message as Comp | undefined)?.content == 'read earlier') {
        throw Error('decoded the consumed prefix')
      }
      return claude(event)
    }
    let resumedTail = await tail(g, path, { session })
    let matches = (text: string) => text.includes('keep this phrase')
    assertEquals(
      await quote(
        g,
        { ...resumedTail, operator: false },
        read,
        ids.ada,
        matches,
      ),
      undefined,
    )
    let kept = await quote(
      g,
      resumedTail,
      read,
      ids.ada,
      matches,
    )
    assertEquals(c(kept, 'content')?.body, 'please keep this phrase')
    assertEquals(c(kept, 'created')?.by, ids.ada)
    assertEquals(c(kept, 'created')?.at, '2026-09-03T00:01:00.000Z')
    assertEquals(c(kept, 'lines')?.start, 6)
    assertEquals(kept?.entry, undefined)
    let resumed = await tail(g, path, { session })
    assertEquals(resumed.line, 1)
    await pull(g, resumed, claude, { person: ids.ada })
    let entries = await g.read(
      line`.entry.session=${session} .order=entry.seq *`,
    )
    assertEquals(entries.map((b) => c(b, 'content')?.body), [
      'read earlier',
      'keep this phrase',
      'another new input',
      'please keep this phrase',
    ])
    assertEquals(entries.at(-1)?.entity.eid, kept?.entity.eid)
  }))

test('lines read in one write are each dated by their own line, and a refused one is left out', async () => {
  let refusing: Plugin = {
    name: 'refusing',
    hooks: {
      precondition: (bundles) => {
        if (bundles.some((b) => c(b, 'content')?.body == 'refuse me')) {
          throw new Refused('not this line')
        }
        return bundles
      },
    },
  }
  let g = graph({
    storage: store(),
    vocab: pages,
    plugins: [sessions(), refusing],
  })
  let { log, path, free } = fixture(g)
  let refused: unknown[] = []
  try {
    let days = ['01', '02', '03', '04'].map((d) => `2026-09-${d}T00:00:00.000Z`)
    log(
      ...['one', 'refuse me', 'three', 'four'].map((m, i) => typed(m, days[i])),
    )
    let t = await tail(g, path, { session: ids.run1 })
    assertEquals(
      await pull(g, t, claude, { report: (e) => refused.push(e) }),
      4,
    )
    let rows = await g.read(
      line`.entry.session=${ids.run1}&.order=entry.seq&*`,
    )
    assertEquals(
      rows.map((b) => [c(b, 'content')?.body, c(b, 'created')?.at]),
      [['one', days[0]], ['three', days[2]], ['four', days[3]]],
    )
    assertEquals(refused.length, 1)
    assertEquals((await tail(g, path, { session: ids.run1 })).line, 4)
  } finally {
    free()
  }
})

test('human text preserves automatic openings across import and resume', async () => {
  for (
    let [session, extra, by, operator] of [
      [{ operator: false }, {}, ids.ada, false],
      [{ operator: true, source: ids.p1 }, {}, ids.ada, false],
      [{ operator: true }, { spawned: { parent: ids.run2 } }, ids.ada, false],
      [{ operator: true }, {}, ids.run2, false],
      [{}, {}, ids.run2, false],
      [{}, {}, ids.ada, true],
      [{ operator: true }, {}, 'imported', true],
    ] as const
  ) {
    await file(async (g, log, path) => {
      await g.apply([{
        entity: { eid: 'imported' },
        session: { id: 'imported', ...session },
        ...extra,
        $actor: { by },
      }])
      log(typed('first human message'))
      await pull(g, await tail(g, path, { session: 'imported' }), claude)
      let [first] = await g.get(['imported'])
      assertEquals(c(first, 'session')?.operator, operator)
      log(typed('another human message'))
      await pull(g, await tail(g, path, { session: 'imported' }), claude)
      let [resumed] = await g.get(['imported'])
      assertEquals(c(resumed, 'session')?.operator, operator)
      assertEquals(await told(g, 'imported'), ['content', 'content'])
    })
  }
})

test('a tail reads on from where the transcript stands, and never twice', async () => {
  let { g, log, path, free } = advancing
  try {
    assertEquals(unchangedCount, 0)
    assertEquals(addedCount, 1)
    // A new tail, as after a restart, starts past what the session holds.
    log(typed('three'))
    let again = await tail(g, path, { session: ids.run1 })
    assertEquals(again.line, 2)
    await pull(g, again, claude)
    assertEquals(await told(g, ids.run1), [
      'content',
      'content+output',
      'content',
    ])
  } finally {
    free()
  }
})

test('a log compressed moves its session to the new file and leaves its updated stamp', async () => {
  let { g, log, path, free } = fixture()
  log(typed('hello'))
  let t = await tail(g, path)
  await pull(g, t, claude)
  let eid = t.session!
  let updated = { at: '2026-01-01T00:00:00.000Z', by: ids.ada }
  await g.apply([{ entity: { eid }, updated }], {
    trusted: true,
    stamp: false,
  })
  let was = c((await g.get([eid]))[0], 'session')?.transcript
  await tail(g, `${path}.zst`)
  let [s] = await g.get([eid])
  assertEquals(s.updated, updated)
  assertEquals(c(s, 'session')?.transcript != was, true)
  free()
})

test('a pull told to stop stops between lines, and the rest is read after', async () => {
  let { g, t, free } = stopping
  try {
    assertEquals(stoppedCount, 1)
    assertEquals(stoppedLine, 1)
    assertEquals(await pull(g, t, claude), 2)
    assertEquals(await told(g, ids.run1), ['content', 'content', 'content'])
  } finally {
    free()
  }
})

test('a resume starts where the log was read, whatever became of its entries', () =>
  file(async (g, log, path) => {
    log(typed('one'), reply(use), 'not json at all')
    await pull(g, await tail(g, path, { session: ids.run1 }), claude, {
      prose: true,
    })
    // The lines that made nothing, and an entry deleted since, stay read.
    let [entry] = await g.read(line`.entry.session=${ids.run1}`)
    await g.apply([{ entity: { eid: entry.entity.eid }, $delete: true }])
    assertEquals((await tail(g, path, { session: ids.run1 })).line, 3)
    // A log that says nothing at all is read once, into a session of its own.
    let quiet = `${path}.quiet`
    io.writeTextFileSync(quiet, 'not json\n')
    await pull(g, await tail(g, quiet, { id: 'quiet' }), claude)
    let [s] = await g.read('.session.id=quiet')
    assertEquals((await tail(g, quiet, { session: s.entity.eid })).line, 1)
  }))

test('lines that make nothing ride the next write, or are marked once the file is quiet', () =>
  file(async (g, log, path) => {
    let resumes = async () => (await tail(g, path, { session: ids.run1 })).line
    log(typed('one'))
    let t = await tail(g, path, { session: ids.run1 })
    await pull(g, t, claude)
    log('not json at all')
    await pull(g, t, claude)
    assertEquals(await resumes(), 1)
    log(typed('two'), 'not json either')
    await pull(g, t, claude)
    assertEquals(await resumes(), 3)
    await rest(g, t)
    assertEquals(await resumes(), 4)
  }))

test('a reply printed in parts is one entry at its first line, and a resume reads its run again', () =>
  file(async (g, log, path) => {
    let piece = (content: string) => ({
      type: 'message',
      role: 'assistant',
      content,
      delta: true,
    })
    let ran = { type: 'tool_use', tool_name: 'ls', tool_id: 't1' }
    log({ type: 'init', session_id: 'g1' }, piece('Hel'), piece('lo'))
    let t = await tail(g, path, { session: ids.run1 })
    await pull(g, t, gemini)
    await rest(g, t)
    // No reading passes a run of parts still being printed.
    assertEquals((await tail(g, path, { session: ids.run1 })).line, 1)
    log(piece('!'), ran, piece('Done.'))
    await pull(g, await tail(g, path, { session: ids.run1 }), gemini, {
      final: true,
    })
    let said = await g.read(line`.entry.session=${ids.run1}&.order=entry.seq&*`)
    assertEquals(
      said.map((b) => c(b, 'content')?.body ?? c(b, 'call')?.name),
      ['Hello!', 'ls', 'Done.'],
    )
    assertEquals(c(said[0], 'lines')?.start, 2)
  }))

test('prose alone: what was typed and what the model said', () =>
  file(async (g, log, path) => {
    log(
      typed('fix it'),
      reply({ type: 'thinking', thinking: 'hmm' }, use),
      answer,
      reply({ type: 'text', text: 'fixed' }),
    )
    let t = await tail(g, path, { session: ids.run1 })
    await pull(g, t, claude, { prose: true })
    assertEquals(await told(g, ids.run1), ['content', 'content+output'])
  }))

test('a compacted summary survives a prose-only import', () =>
  file(async (g, log, path) => {
    log(
      typed('old instruction'),
      { type: 'system', subtype: 'compact_boundary' },
      {
        type: 'user',
        isCompactSummary: true,
        message: { content: 'Keep the bridge.' },
      },
      typed('Make it blue'),
    )
    await pull(g, await tail(g, path, { session: ids.run1 }), claude, {
      prose: true,
      person: ids.ada,
    })
    let rows = await g.read(
      line`.entry.session=${ids.run1}&.order=entry.seq&*`,
    )
    assertEquals(rows.map((b) => c(b, 'content')?.body), [
      'old instruction',
      'Keep the bridge.',
      'Make it blue',
    ])
    assertEquals(c(rows[1], 'checkpoint'), {})
    assertEquals(c(rows[1], 'created')?.by, undefined)
  }))

test('what a compaction kept and wrote again under its first date is read once', () =>
  file(async (g, log, path) => {
    let at = (minute: number, line: object) => ({
      ...line,
      timestamp: `2026-12-14T10:0${minute}:00.000Z`,
    })
    log(
      at(1, typed('look into it')),
      at(2, reply({ type: 'text', text: 'Looked.' })),
      at(3, { type: 'system', subtype: 'compact_boundary' }),
      at(1, typed('look into it')),
      at(2, reply({ type: 'text', text: 'Looked.' })),
      at(4, typed('and now?')),
    )
    await pull(g, await tail(g, path, { session: ids.run1 }), claude)
    let rows = await g.read(
      line`.entry.session=${ids.run1}&.order=entry.seq&*`,
    )
    assertEquals(rows.map((b) => c(b, 'content')?.body), [
      'look into it',
      'Looked.',
      'and now?',
    ])
  }))

test('two logs of one session each keep their own entries and their own place', async () => {
  let { g, path, free } = separate
  try {
    await pull(g, otherTail, claude)
    let said = await g.read(
      line`.entry.session=${ids.run1}&.order=entry.seq&*`,
    )
    assertEquals(said.map((b) => c(b, 'content')?.body), [
      'one',
      'two',
      'elsewhere',
    ])
    assertEquals((await tail(g, path, { session: ids.run1 })).line, 2)
    assertEquals((await tail(g, other, { session: ids.run1 })).line, 1)
  } finally {
    free()
  }
})

for (let size of [65535, 65536, 65537, 131073]) {
  let f = await prepared('ø'.repeat(size), typed('after the boundary'))
  await pull(f.g, f.t, claude, { until: 0 })
  let resumed = await tail(f.g, f.path, { session: ids.run1 })
  let offset = resumed.at, count = await pull(f.g, resumed, claude)
  f.free()
  test(`a resumed UTF-8 transcript finds the next line past ${size} characters`, () => {
    assertEquals(offset, size * 2 + 1)
    assertEquals(count, 1)
  })
}

// A resumed request must carry the same conversation as one read without a
// restart, even when rebuilding that conversation takes several pulls.
let replaying = async () => {
  let f = await prepared(
    typed('ø'.repeat(40_000)),
    reply(use),
    answer,
  )
  await pull(f.g, f.t, claude)
  f.log({
    type: 'assistant',
    message: {
      id: 'request-after-resume',
      content: [{ type: 'text', text: 'done' }],
      usage: { input_tokens: 40_000, output_tokens: 1 },
    },
  })
  return { ...f, resumed: await tail(f.g, f.path, { session: ids.run1 }) }
}
let slicedReplay = await replaying()
let abortedReplay = await replaying()
let continuousReplay = await replaying()
await pull(continuousReplay.g, continuousReplay.t, claude)
let [continuousRequest] = await continuousReplay.g.read(
  '.ask .usage ?context_parts',
)
continuousReplay.free()

let replayResult = async (f: Awaited<ReturnType<typeof replaying>>) => {
  let [request] = await f.g.read('.ask .usage ?context_parts')
  assertEquals(request.context_parts, continuousRequest.context_parts)
  assertEquals((await tail(f.g, f.path, { session: ids.run1 })).line, 4)
}

test('a resumed transcript rebuilds its context within each pull deadline', async () => {
  let f = slicedReplay, seen: string[] = []
  let read = (e: Record<string, unknown>) => {
    seen.push(String(e.type))
    return claude(e)
  }
  try {
    assertEquals(await pull(f.g, f.resumed, read, { until: 0 }), 0)
    assertEquals(seen, ['user'])
    assertEquals((await f.g.read('.ask .usage')).length, 0)
    assertEquals(await pull(f.g, f.resumed, read, { until: 0 }), 0)
    assertEquals(seen, ['user', 'assistant'])
    assertEquals(await pull(f.g, f.resumed, read, { until: 0 }), 1)
    assertEquals(seen, ['user', 'assistant', 'user', 'assistant'])
    await replayResult(f)
  } finally {
    f.free()
  }
})

test('an abort stops context reconstruction between lines and resumes without losing context', async () => {
  let f = abortedReplay, stop = new AbortController(), seen = 0
  try {
    assertEquals(
      await pull(f.g, f.resumed, (e) => {
        seen++
        stop.abort()
        return claude(e)
      }, { signal: stop.signal }),
      0,
    )
    assertEquals(seen, 1)
    assertEquals(await pull(f.g, f.resumed, claude), 1)
    await replayResult(f)
  } finally {
    f.free()
  }
})

let closingArchive = await prepared()
let archiveReads = 0, archiveStop = new AbortController()
let closedTail = await tail(closingArchive.g, closingArchive.path, {
  session: ids.run1,
  version: 'compressed-version',
  stream: {
    done: false,
    close: () => Promise.resolve(),
    read: () => {
      if (++archiveReads == 1) return Promise.resolve('{"type":"user"')
      if (archiveReads > 2) throw new Error('reading a closed archive again')
      archiveStop.abort()
      return Promise.resolve(undefined)
    },
  },
})

test('an archive closed during a partial line stops without finishing the transcript', async () => {
  try {
    assertEquals(
      await pull(closingArchive.g, closedTail, claude, {
        signal: archiveStop.signal,
      }),
      0,
    )
    assertEquals(archiveReads, 2)
    assertEquals(closedTail.rest, '{"type":"user"')
    assertEquals(
      c(
        (await closingArchive.g.get([closedTail.file.entity.eid]))[0],
        'transcript',
      )?.finished,
      undefined,
    )
  } finally {
    closingArchive.free()
  }
})
