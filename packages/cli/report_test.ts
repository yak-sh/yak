// A host's report hook writes outside its watched graph. Intake opens the
// independent tracker and preserves the failing call's attribution.

import { clock, equal, test } from '@yaks/testing'
import { reporter } from './report.ts'
import { files } from '@yaks/tracker/file'
import { compose } from './host.ts'
import { read } from './config.ts'
import { mint } from '@yaks/graph'
import { service } from '../tracker/service.ts'
import { comp } from '../tracker/model.ts'
import { delivery } from '@yaks/tracker/remote'
import { CallError } from '@yaks/tools/errors'
import { ram } from '@yaks/ram'
import { door } from '../../workers/tracker/door.ts'
import { options, platform, store, vocab } from '../../workers/tracker/core.ts'
import { recall } from '@yaks/session'

export let trackerConfig = (dir: string) => ({
  db: `${dir}/tracker.db`,
  tracker: { spool: `${dir}/spool`, commit: 'a'.repeat(40) },
  plugins: [
    '@yaks/kernel',
    '@yaks/provenance',
    '@yaks/doc',
    '@yaks/tools',
    '@yaks/api',
    '@yaks/mail',
    '@yaks/wake',
    '@yaks/process',
    '@yaks/effects',
    '@yaks/tracker',
    '@yaks/timing',
  ],
})

let recalled = await (async () => {
  let dir = await Deno.makeTempDir()
  let config = { ...trackerConfig(dir), db: ':memory:' }
  let host = await compose(config, ['graph', '@yaks/tracker'], undefined, {})
  let report = reporter(config)
  try {
    let time = clock(Date.parse('2026-12-15T00:00:00Z'))
    let answer = recall(
      {
        graph: host.graph,
        clock: time,
        report,
        meaning: () => new Promise(() => {}),
      },
      20,
      '/session/hook',
    ).said(
      'immutable attachment versions',
      new Date(time.now()).toISOString(),
      { by: mint() },
    )
    await time.advance(20)
    await answer
    await report.close()
    await service(host)
    return await host.graph.read('.error ?during ?exception *')
  } finally {
    await host.close()
    await Deno.remove(dir, { recursive: true })
  }
})()

test('a prompt recall deadline is admitted by the box tracker', () => {
  equal(recalled.length, 1)
  equal(comp(recalled[0], 'exception').type, 'TimeoutError')
  equal(
    (comp(recalled[0], 'error').tags as Record<string, unknown>).door,
    '/session/hook',
  )
})

// Reopen the composed spool and exercise both remote outcomes once at load;
// the case inspects their receipts without timing real fsyncs or composition.
let composed = await (async () => {
  let dir = await Deno.makeTempDir()
  let config = { ...trackerConfig(dir), db: ':memory:' }
  let host = await compose(config, ['graph', '@yaks/tracker'], undefined, {})
  try {
    let actor = { by: mint(), via: mint() }
    let entity = mint(), process = mint()
    let trace = () => {
      let eid = mint()
      return [{
        entity: { eid },
        trace: {
          op: 'request',
          name: 'box request',
          at: new Date().toISOString(),
        },
      }, {
        entity: { eid: mint() },
        span: { trace: eid, op: 'query', name: 'box query' },
        elapsed: { start: 0, ms: 1 },
        rows_read: { n: 5 },
      }]
    }
    let traced = trace(), mixed = trace()
    await files(config.tracker.spool).append(`${JSON.stringify(traced)}\n`)
    let resolve!: (commit: string) => void
    let commit = new Promise<string>((done) => resolve = done)
    let report = reporter(config, actor, commit, {
      command: 'yak graph query',
      roles: 'graph',
    })
    let pending = report(new Error('failure'), {
      during: { entity, process },
      tags: { handler: 'mail_post' },
    })
    let closing = report.close()
    let beforeCommit =
      (await Array.fromAsync(files(config.tracker.spool).source())).length
    resolve('a'.repeat(40))
    await pending
    await closing
    let records = await Array.fromAsync(files(config.tracker.spool).source())
    let original = records.find((record) =>
      record.rows.some((row) => row.error)
    )!
    await files(config.tracker.spool).append(
      `${JSON.stringify([...original.rows, ...mixed])}\n`,
    )
    await original.ack()
    let remote = { url: 'https://tracker.test', secret: 'test-only' }
    let tracker = store(ram(vocab, options), { sink: () => {} })
    let route = door(tracker, platform, remote.secret)
    let go = ((input, init) => route(new Request(input, init))) as typeof fetch
    let failed = (() =>
      Promise.resolve(new Response(null, { status: 400 }))) as typeof fetch
    let refused = false
    try {
      await service(host, { remote, fetch: failed })
    } catch {
      refused = true
    }
    let [record] = await Array.fromAsync(files(config.tracker.spool).source())
    let retainedRows = record.rows.length
    let refusedTraces = (await host.graph.read('.trace *')).length
    await delivery(remote, go)(record.rows.filter((row) =>
      row.error
    ))
    await service(host, { remote, fetch: go })
    let remoteRows = await tracker.graph.read('.error ?created ?during *')
    let local = await host.graph.read('.error ?created ?during *')
    let eid = original.rows.find((row) => row.error)!.entity.eid
    let rows = local.filter((row) => row.entity.eid == eid)
    let notices = local.filter((row) => row.entity.eid != eid)
    return {
      actor,
      entity,
      beforeCommit,
      refused,
      retainedRows,
      refusedTraces,
      remoteRows,
      rows,
      notices,
      remoteTraces: await tracker.graph.read('.trace *'),
      traces: (await host.graph.read('.trace *')).length,
      spans: (await host.graph.read('.span *')).length,
      left: await Array.fromAsync(files(config.tracker.spool).source()),
    }
  } finally {
    await host.close()
    await Deno.remove(dir, { recursive: true })
  }
})()
test('a composed tracker drains a separate spool, preserving error attribution', () => {
  let { actor, entity, remoteRows, rows } = composed
  equal(composed.beforeCommit, 1)
  equal(composed.refused, true)
  equal(composed.retainedRows, 3)
  // Both pure and mixed traces are admitted locally while the remote refuses.
  equal(composed.refusedTraces, 2)
  equal(remoteRows.length, 1)
  equal(remoteRows[0].entity.eid, rows[0].entity.eid)
  let { source, handler, command } = comp(remoteRows[0], 'error')
    .tags as Record<string, string>
  equal([source, handler, command], ['box', 'mail_post', 'yak graph query'])
  equal(comp(remoteRows[0], 'created').by, actor.by)
  equal(comp(remoteRows[0], 'during').entity, entity)
  equal(composed.remoteTraces, [])
  equal([composed.traces, composed.spans], [2, 2])
  // Each refusal admits its own local health notice, not another delivery.
  equal(composed.notices.map((row) => comp(row, 'exception').value).sort(), [
    'Tracker delivery sync failed: Remote tracker refused intake (400)',
    'Tracker standing sync failed: Remote tracker refused the read (400)',
  ])
  equal(rows.length, 1)
  equal(comp(rows[0], 'created').by, actor.by)
  equal(comp(rows[0], 'created').via, actor.via)
  equal(comp(rows[0], 'during').entity, entity)
  equal(composed.left, [])
})

test('a reporter leaves the caller untouched when its spool cannot open', async () => {
  let blocked = Deno.makeTempFileSync()
  let log = console.error
  let errors: unknown[][] = []
  console.error = (...args) => {
    errors.push(args)
  }
  try {
    await reporter({ tracker: { spool: `${blocked}/spool` } })(Error('broken'))
    // The record the spool refused is written where an operator still sees it.
    equal(errors.length, 2)
    equal(errors[1].some((part) => String(part).includes('broken')), true)
  } finally {
    console.error = log
    Deno.removeSync(blocked)
  }
})

test('relative reporter spool resolves with its config, not process cwd', async () => {
  let dir = await Deno.makeTempDir()
  try {
    await Deno.writeTextFile(
      `${dir}/yak.json`,
      JSON.stringify({
        db: 'tracker.db',
        tracker: { spool: 'spool' },
      }),
    )
    equal(read(`${dir}/yak.json`).tracker?.spool, `${dir}/spool`)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

// What a stopping host aborts with is its own winding down: a model call or
// tool that rejects with it, and whoever catches that, reports nothing.
test('a host that stops reports its own abort as no failure', async () => {
  let dir = await Deno.makeTempDir()
  let config = { ...trackerConfig(dir), db: ':memory:' }
  let log = console.error
  console.error = () => {}
  let host = await compose(config, ['graph', '@yaks/tracker'], undefined, {})
  try {
    host.stop()
    void Promise.reject(host.stopping!.reason)
    await new Promise((done) => setTimeout(done, 0))
    await host.report?.(host.stopping!.reason)
    await host.report?.(new Error('broken while stopping'))
  } finally {
    await host.close()
    console.error = log
  }
  let records = await Array.fromAsync(files(config.tracker.spool).source())
  let thrown = records.flatMap((r) => r.rows).flatMap((row) =>
    row.exception ? [comp(row, 'exception')] : []
  )
  await Deno.remove(dir, { recursive: true })
  equal(thrown.map((e) => e.value), ['broken while stopping'])
})

// A rejection nobody held, a refusal's too, answered no one: the host it
// surfaced in reports it once and goes on answering.
test('a host reports a stray rejection and lives on', async () => {
  let dir = await Deno.makeTempDir()
  let config = { ...trackerConfig(dir), db: ':memory:' }
  let log = console.error
  console.error = () => {}
  let host = await compose(config, ['graph', '@yaks/tracker'], undefined, {})
  let read
  try {
    void Promise.reject(
      new CallError('remote', 'Remote tracker refused the read (400)'),
    )
    await new Promise((done) => setTimeout(done, 0))
    read = await host.graph.read('.doc .limit=1')
  } finally {
    await host.close()
    console.error = log
  }
  let records = await Array.fromAsync(files(config.tracker.spool).source())
  let thrown = records.flatMap((r) => r.rows).flatMap((row) =>
    row.exception ? [comp(row, 'exception')] : []
  )
  await Deno.remove(dir, { recursive: true })
  equal(Array.isArray(read), true)
  equal(thrown.map((e) => [e.value, e.mechanism]), [
    ['Remote tracker refused the read (400)', 'onunhandledrejection'],
  ])
})

test('a tracker-only report files without printing a command failure', async () => {
  let dir = await Deno.makeTempDir()
  let spool = `${dir}/spool`
  let log = console.error
  let errors: unknown[][] = []
  console.error = (...args) => void errors.push(args)
  try {
    let error = Error('yak graph_show took over one second')
    let notice = { silent: true, fault: 'yak-slow:graph_show' }
    await reporter({ tracker: { spool } })(error, notice)
    let records = await Array.fromAsync(files(spool).source())
    equal(records.length, 1)
    let row = records[0].rows.find((row) => row.error)!
    equal(comp(row, 'exception').value, error.message)
    // An unavailable spool must not turn the same notice into a stderr error.
    let blocked = `${dir}/blocked`
    await Deno.writeTextFile(blocked, '')
    await reporter({ tracker: { spool: `${blocked}/bad` } })(error, notice)
    equal(errors, [])
  } finally {
    console.error = log
    await Deno.remove(dir, { recursive: true })
  }
})
